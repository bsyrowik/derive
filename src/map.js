import leaflet from 'leaflet';
import 'leaflet-providers';
import 'leaflet-easybutton';

import * as ui from './ui';
import {
    normalizeOptions,
    getTrackStyle,
    sortTracksByActivityOrder,
} from './options';
import { exportMapToPng } from './export';


// Vancouver is the center of the universe
const INIT_COORDS = [49.249, -123.119];

// Injected at build time (see webpack.config.js). Get a key at:
//   - https://carto.com/basemaps/apikey/
// and restrict it to your site's domain in the Carto dashboard.
const CARTO_API_KEY = process.env.CARTO_API_KEY;


export default class GpxMap {
    constructor(options) {
        this.options = normalizeOptions(options);
        this.tracks = [];
        this.filters = {
            minDate: null,
            maxDate: null,
        };
        this.imageMarkers = [];
        this.interactionMode = 'pan';
        this.exportCornerPoints = [];

        this.map = leaflet.map('background-map', {
            center: INIT_COORDS,
            zoom: 10,
            preferCanvas: true,
        });

        this.exportOverlayLayer = leaflet.layerGroup().addTo(this.map);

        leaflet.easyButton({
            type: 'animate',
            states: [{
                icon: 'fa-camera fa-lg',
                stateName: 'default',
                title: 'Export as png',
                onClick: () => {
                    ui.buildExportModal(
                        this.map,
                        this.getSelectedExportBounds(),
                        (exportOptions, output) => {
                            this.screenshot(exportOptions, output);
                        }
                    ).show();
                }
            }]
        }).addTo(this.map);

        leaflet.easyButton({
            type: 'animate',
            states: [{
                icon: 'fa-sliders fa-lg',
                stateName: 'default',
                title: 'Open settings dialog',
                onClick: () => {
                    ui.buildSettingsModal(this.tracks, this.options, (opts) => {
                        this.updateOptions(opts);
                        this.saveOptions(opts);
                    }).show();
                },
            }],
        }).addTo(this.map);

        leaflet.easyButton({
            type: 'animate',
            states: [{
                icon: 'fa-filter fa-lg',
                stateName: 'default',
                title: 'Filter displayed tracks',
                onClick: () => {
                    ui.buildFilterModal(this.tracks, this.filters, (f) => {
                        this.filters = f;
                        this.applyFilters();
                    }).show();
                }
            }]
        }).addTo(this.map);

        this.viewAll = leaflet.easyButton({
            type: 'animate',
            states: [{
                icon: 'fa-map fa-lg',
                stateName: 'default',
                title: 'Zoom to all tracks',
                onClick: () => {
                    this.center();
                },
            }],
        }).addTo(this.map);

        this.initExportCornerControls();

        this.markScrolled = () => {
            this.map.removeEventListener('movestart', this.markScrolled);
            this.scrolled = true;
        };

        this.clearScroll();
        this.viewAll.disable();
        this.switchTheme(this.options.theme);
        this.requestBrowserLocation();
    }

    clearScroll() {
        this.scrolled = false;
        this.map.addEventListener('movestart', this.markScrolled);
    }

    initExportCornerControls() {
        this.panButton = leaflet.easyButton({
            type: 'animate',
            states: [{
                icon: 'fa-hand-paper-o fa-lg',
                stateName: 'default',
                title: 'Pan map',
                onClick: () => this.setInteractionMode('pan'),
            }],
        });

        this.pickPointsButton = leaflet.easyButton({
            type: 'animate',
            states: [{
                icon: 'fa-crosshairs fa-lg',
                stateName: 'default',
                title: 'Click map to set NW and SE export corners',
                onClick: () => this.setInteractionMode('pickPoints'),
            }],
        });

        this.clearPointsButton = leaflet.easyButton({
            type: 'animate',
            states: [{
                icon: 'fa-times fa-lg',
                stateName: 'default',
                title: 'Clear NW/SE export corners',
                onClick: () => this.clearExportCornerPoints(),
            }],
        });

        leaflet.easyBar([
            this.panButton,
            this.pickPointsButton,
            this.clearPointsButton,
        ]).addTo(this.map);

        this.clearPointsButton.disable();

        const CoordControl = leaflet.Control.extend({
            options: {
                position: 'bottomleft',
            },
            onAdd: () => {
                const container = leaflet.DomUtil.create('div', 'coord-readout');
                container.style.display = 'none';
                this.coordReadoutContainer = container;
                return container;
            },
        });
        this.map.addControl(new CoordControl());

        this.lastHoverLatLng = null;
        this.map.on('mousemove', (e) => {
            if (this.interactionMode !== 'pickPoints') {
                return;
            }
            this.lastHoverLatLng = this.normalizeCornerLatLng(e.latlng);
            this.updateCoordReadout();
        });

        this.map.on('mouseout', () => {
            if (this.interactionMode !== 'pickPoints') {
                return;
            }
            this.lastHoverLatLng = null;
            this.updateCoordReadout();
        });

        this.map.on('click', (e) => {
            if (this.interactionMode !== 'pickPoints') {
                return;
            }
            const pt = this.normalizeCornerLatLng(e.latlng);
            if (this.exportCornerPoints.length >= 2) {
                this.exportCornerPoints = [pt];
            } else {
                this.exportCornerPoints.push(pt);
            }
            this.renderExportCornerOverlay();
            this.updateCoordReadout();
        });

        this.setInteractionMode('pan');
    }

    normalizeCornerLatLng(latlng) {
        const wrapped = this.map.wrapLatLng(latlng);
        return {
            lat: Math.max(-85, Math.min(85, wrapped.lat)),
            lng: Math.max(-180, Math.min(180, wrapped.lng)),
        };
    }

    setInteractionMode(mode) {
        this.interactionMode = mode === 'pickPoints' ? 'pickPoints' : 'pan';
        const container = this.map.getContainer();

        if (this.interactionMode === 'pickPoints') {
            this.map.dragging.disable();
            container.style.cursor = 'crosshair';
            leaflet.DomUtil.addClass(this.pickPointsButton.button, 'active-tool');
            leaflet.DomUtil.removeClass(this.panButton.button, 'active-tool');
            this.coordReadoutContainer.style.display = '';
            this.updateCoordReadout();
        } else {
            this.map.dragging.enable();
            container.style.cursor = '';
            leaflet.DomUtil.addClass(this.panButton.button, 'active-tool');
            leaflet.DomUtil.removeClass(this.pickPointsButton.button, 'active-tool');
            this.lastHoverLatLng = null;
            this.coordReadoutContainer.style.display = 'none';
        }
    }

    clearExportCornerPoints() {
        this.exportCornerPoints = [];
        this.renderExportCornerOverlay();
        this.updateCoordReadout();
    }

    getSelectedExportBounds() {
        if (this.exportCornerPoints.length < 2) {
            return null;
        }
        const p1 = this.exportCornerPoints[0];
        const p2 = this.exportCornerPoints[1];
        const nwLat = Math.max(p1.lat, p2.lat);
        const seLat = Math.min(p1.lat, p2.lat);
        const nwLng = Math.min(p1.lng, p2.lng);
        const seLng = Math.max(p1.lng, p2.lng);

        if (nwLat <= seLat || seLng <= nwLng) {
            return null;
        }

        return {
            nwLat,
            nwLng,
            seLat,
            seLng,
        };
    }

    renderExportCornerOverlay() {
        this.exportOverlayLayer.clearLayers();

        if (this.exportCornerPoints.length === 0) {
            this.clearPointsButton.disable();
            return;
        }

        this.clearPointsButton.enable();

        const crosshairStyle = {
            color: '#ffeb3b',
            weight: 1.5,
            dashArray: '6, 4',
            opacity: 0.9,
            interactive: false,
        };

        this.exportCornerPoints.forEach((pt, idx) => {
            // N-S crosshair line
            leaflet.polyline([[-85.0511, pt.lng], [85.0511, pt.lng]], crosshairStyle)
                .addTo(this.exportOverlayLayer);

            // E-W crosshair line
            leaflet.polyline([[pt.lat, -180], [pt.lat, 180]], crosshairStyle)
                .addTo(this.exportOverlayLayer);

            const marker = leaflet.marker([pt.lat, pt.lng], {
                draggable: true,
                icon: leaflet.divIcon({
                    className: 'export-corner-marker',
                    iconSize: [12, 12],
                    iconAnchor: [6, 6],
                }),
            });

            marker.on('click', (e) => {
                leaflet.DomEvent.stopPropagation(e);
            });

            marker.on('drag', (e) => {
                this.exportCornerPoints[idx] = this.normalizeCornerLatLng(e.target.getLatLng());
                this.updateCrosshairPolylinesOnly();
                this.updateCoordReadout();
            });

            marker.on('dragend', () => {
                this.renderExportCornerOverlay();
                this.updateCoordReadout();
            });

            marker.addTo(this.exportOverlayLayer);
        });

        const bounds = this.getSelectedExportBounds();
        if (bounds) {
            leaflet.rectangle(
                [[bounds.nwLat, bounds.nwLng], [bounds.seLat, bounds.seLng]],
                {
                    color: '#ffeb3b',
                    weight: 1.5,
                    opacity: 0.9,
                    fillColor: '#ffeb3b',
                    fillOpacity: 0.1,
                    interactive: false,
                }
            ).addTo(this.exportOverlayLayer);
        }
    }

    updateCrosshairPolylinesOnly() {
        const layers = this.exportOverlayLayer.getLayers();
        let layerIdx = 0;
        for (let i = 0; i < this.exportCornerPoints.length; i++) {
            const pt = this.exportCornerPoints[i];
            const nsLine = layers[layerIdx++];
            const ewLine = layers[layerIdx++];
            layerIdx++; // skip marker being dragged
            if (nsLine && typeof nsLine.setLatLngs === 'function') {
                nsLine.setLatLngs([[-85.0511, pt.lng], [85.0511, pt.lng]]);
            }
            if (ewLine && typeof ewLine.setLatLngs === 'function') {
                ewLine.setLatLngs([[pt.lat, -180], [pt.lat, 180]]);
            }
        }
        const rect = layers[layerIdx];
        const bounds = this.getSelectedExportBounds();
        if (rect && bounds && typeof rect.setBounds === 'function') {
            rect.setBounds([[bounds.nwLat, bounds.nwLng], [bounds.seLat, bounds.seLng]]);
        }
    }

    updateCoordReadout() {
        if (!this.coordReadoutContainer || this.interactionMode !== 'pickPoints') {
            return;
        }

        const coordLine = this.lastHoverLatLng
            ? `Lat: ${this.lastHoverLatLng.lat.toFixed(6)}, Lng: ${this.lastHoverLatLng.lng.toFixed(6)}`
            : 'Move mouse over map';

        let hint;
        const bounds = this.getSelectedExportBounds();
        if (this.exportCornerPoints.length === 0) {
            hint = 'Click map to set 1st corner (NW)';
        } else if (this.exportCornerPoints.length === 1) {
            const p1 = this.exportCornerPoints[0];
            hint = `1st corner: ${p1.lat.toFixed(4)}, ${p1.lng.toFixed(4)} — click to set 2nd corner (SE)`;
        } else if (bounds) {
            hint = `NW: ${bounds.nwLat.toFixed(4)}, ${bounds.nwLng.toFixed(4)} | SE: ${bounds.seLat.toFixed(4)}, ${bounds.seLng.toFixed(4)} (click to reset)`;
        } else {
            hint = 'Corners share a line — drag a point or click to reset';
        }

        this.coordReadoutContainer.innerHTML = '';
        const coordDiv = document.createElement('div');
        coordDiv.textContent = coordLine;
        const hintDiv = document.createElement('div');
        hintDiv.className = 'coord-readout-hint';
        hintDiv.textContent = hint;
        this.coordReadoutContainer.appendChild(coordDiv);
        this.coordReadoutContainer.appendChild(hintDiv);
    }

    switchTheme(themeName) {
        if (this.mapTiles) {
            this.mapTiles.removeFrom(this.map);
        }

        if (themeName !== 'No map') {
            let options = themeName.startsWith('CartoDB.')
                ? {apikey: CARTO_API_KEY}
                : {};

            this.mapTiles = leaflet.tileLayer.provider(themeName, options);
            this.mapTiles.addTo(this.map, {detectRetina: true});
        }
    }

    saveOptions(opts) {
        window.localStorage.setItem('options', JSON.stringify(normalizeOptions(opts)));
    }

    restoreSavedOptions() {
        let saved = window.localStorage.getItem('options');
        if (saved === null) {
            return;
        }

        try {
            let opts = JSON.parse(saved);
            if (opts && typeof opts === 'object') {
                this.updateOptions(opts);
            }
        } catch (err) {
            console.error('Failed to restore saved options:', err);
        }
    }

    updateOptions(opts) {
        const nextOptions = normalizeOptions(opts);
        const orderChanged = JSON.stringify(nextOptions.activityOrder)
            !== JSON.stringify(this.options.activityOrder);

        if (nextOptions.theme !== this.options.theme) {
            this.switchTheme(nextOptions.theme);
        }

        if (nextOptions.lineOptions.overrideExisting) {
            this.tracks.forEach((track) => {
                const style = getTrackStyle(track, nextOptions);
                track.line.setStyle({
                    color: style.color,
                    weight: style.weight,
                    opacity: style.opacity,
                });

                track.line.redraw();
            });

            let markerOptions = nextOptions.markerOptions;
            this.imageMarkers.forEach(i => {
                i.setStyle({
                    color: markerOptions.color,
                    weight: markerOptions.weight,
                    opacity: markerOptions.opacity,
                    radius: markerOptions.radius
                });

                i.redraw();
            });

        }

        this.options = nextOptions;

        if (orderChanged) {
            this.applyTrackOrder();
        }
    }

    applyTrackOrder() {
        this.tracks = sortTracksByActivityOrder(this.tracks, this.options);
        for (const track of this.tracks) {
            if (track.visible && track.line && typeof track.line.bringToFront === 'function') {
                track.line.bringToFront();
            }
        }
        for (const marker of this.imageMarkers) {
            if (marker && typeof marker.bringToFront === 'function') {
                marker.bringToFront();
            }
        }
    }

    applyFilters() {
        const dateBounds = {
            min: new Date(this.filters.minDate || '1900/01/01'),
            max: new Date(this.filters.maxDate || '2500/01/01'),
        };

        // NOTE: Tracks that don't have an associated timestamp will never be
        // excluded.
        const filters = [
            (t) => t.timestamp && dateBounds.min > t.timestamp,
            (t) => t.timestamp && dateBounds.max < t.timestamp,
        ];

        let needsReorder = false;
        for (let track of this.tracks) {
            let hideTrack = filters.some(f => f(track));

            if (hideTrack && track.visible) {
                track.line.remove();
            } else if (!hideTrack && !track.visible){
                track.line.addTo(this.map);
                needsReorder = true;
            }

            track.visible = !hideTrack;
        }

        if (needsReorder) {
            this.applyTrackOrder();
        }
    }

    // Try to pull geo location from browser and center the map
    requestBrowserLocation() {
        navigator.geolocation.getCurrentPosition(pos => {
            if (!this.scrolled && this.tracks.length === 0) {
                this.map.panTo([pos.coords.latitude, pos.coords.longitude], {
                    noMoveStart: true,
                    animate: false,
                });
                // noMoveStart doesn't seem to have an effect, see Leaflet
                // issue: https://github.com/Leaflet/Leaflet/issues/5396
                this.clearScroll();
            }
        });
    }

    addTrack(track) {
        this.viewAll.enable();
        let style = getTrackStyle(track, this.options);
        let lineOptions = Object.assign({}, this.options.lineOptions, style);

        let line = leaflet.polyline(track.points, lineOptions);
        line.addTo(this.map);

        this.tracks.push(Object.assign({line, visible: true}, track));
    }

    async markerClick(image) {
        const latitude = await image.latitude();
        const longitude = await image.longitude();
        const imageData = await image.getImageData();

        let latlng = leaflet.latLng(latitude, longitude);

        leaflet.popup({minWidth: 512})
            .setLatLng(latlng)
            .setContent(`<img src="${imageData}" width="512" height="100%">`)
            .addTo(this.map);
    }

    async addImage(image) {
        const lat = await image.latitude();
        const lng = await image.longitude();

        let latlng = leaflet.latLng(lat, lng);
        let markerOptions = Object.assign({}, this.options.markerOptions);

        let marker = leaflet.circleMarker(latlng, markerOptions)
            .on('click', () => {
                this.markerClick(image);
            })
            .addTo(this.map);

        this.imageMarkers.push(marker);
    }

    // Center the map if the user has not yet manually panned the map
    recenter() {
        if (!this.scrolled) {
            this.center();
        }
    }

    center() {
        // If there are no tracks, then don't try to get the bounds, as there
        // would be an error
        if (this.tracks.length === 0 && this.imageMarkers.length === 0) {
            return;
        }

        let tracksAndImages = this.tracks.map(t => t.line)
            .concat(this.imageMarkers);

        this.map.fitBounds((new leaflet.featureGroup(tracksAndImages)).getBounds(), {
            noMoveStart: true,
            animate: false,
            padding: [50, 20],
        });

        if (!this.scrolled) {
            this.clearScroll();
        }
    }

    screenshot(exportOptions, domNode) {
        let options = typeof exportOptions === 'string'
            ? { format: exportOptions, resolutionScale: 1, areaMode: 'multiplier', areaScale: 1 }
            : exportOptions;

        if (domNode._exportUrl) {
            URL.revokeObjectURL(domNode._exportUrl);
            domNode._exportUrl = null;
        }

        let link = document.createElement('a');

        if (options.format === 'png') {
            exportMapToPng(this, options)
                .then((result) => {
                    let url = URL.createObjectURL(result.blob);
                    domNode._exportUrl = url;
                    link.download = 'derive-export.png';
                    link.innerText = `Download as PNG (${result.width} x ${result.height})`;
                    link.href = url;
                    domNode.innerText = '';
                    domNode.appendChild(link);
                })
                .catch((err) => {
                    console.error(err);
                    domNode.innerHTML = '';
                    let span = document.createElement('span');
                    span.className = 'failures';
                    span.textContent = err.message || 'Failed to render PNG.';
                    domNode.appendChild(span);
                });
        } else if (options.format === 'svg') {
            link.innerText = 'Download as SVG';

            const scale = 2;
            const bounds = this.map.getPixelBounds();
            bounds.min = bounds.min.multiplyBy(scale);
            bounds.max = bounds.max.multiplyBy(scale);
            const left = bounds.min.x;
            const top = bounds.min.y;
            const width = bounds.getSize().x;
            const height = bounds.getSize().y;

            let svg = leaflet.SVG.create('svg');
            let root = leaflet.SVG.create('g');

            svg.setAttribute('viewBox', `${left} ${top} ${width} ${height}`);

            this.tracks.forEach(track => {
                // Project each point from LatLng, scale it up, round to
                // nearest 1/10 (by multiplying by 10, rounding and
                // dividing), and reducing by removing duplicates (when two
                // consecutive points have rounded to the same value)
                let pts = track.points.map(ll =>
                    this.map.project(ll)
                        .multiplyBy(scale * 10)
                        .round()
                        .divideBy(10)
                ).reduce((acc, next) => {
                    if (acc.length === 0 ||
                            acc[acc.length - 1].x !== next.x ||
                            acc[acc.length - 1].y !== next.y) {
                        acc.push(next);
                    }
                    return acc;
                }, []);

                // If none of the points on the track are on the screen,
                // don't export the track
                if (!pts.some(pt => bounds.contains(pt))) {
                    return;
                }
                let path = leaflet.SVG.pointsToPath([pts], false);
                let el = leaflet.SVG.create('path');

                el.setAttribute('stroke', track.line.options.color);
                el.setAttribute('stroke-opacity', track.line.options.opacity);
                el.setAttribute('stroke-width', scale * track.line.options.weight);
                el.setAttribute('stroke-linecap', 'round');
                el.setAttribute('stroke-linejoin', 'round');
                el.setAttribute('fill', 'none');

                el.setAttribute('d', path);

                root.appendChild(el);
            });

            svg.appendChild(root);

            let xml = (new XMLSerializer()).serializeToString(svg);
            link.download = 'derive-export.svg';

            let blob = new Blob([xml], {type: 'application/octet-stream'});
            let url = URL.createObjectURL(blob);
            domNode._exportUrl = url;
            link.href = url;

            domNode.innerText = '';
            domNode.appendChild(link);
        }
    }
}
