import leaflet from 'leaflet';

const MAX_CANVAS_SIDE = 16384;
const MAX_CANVAS_PIXELS = 100000000;
const MAX_TILE_COUNT = 2500;
const TILE_LOAD_CONCURRENCY = 12;

export function validateExportOptions(raw, hasViewport) {
    const format = raw && raw.format === 'svg' ? 'svg' : 'png';
    if (format === 'svg') {
        return { format: 'svg' };
    }

    const resolutionScale = Number(raw.resolutionScale);
    if (!Number.isFinite(resolutionScale) || resolutionScale <= 0 || resolutionScale > 16) {
        throw new Error('Resolution multiplier must be between 0.25 and 16.');
    }

    const areaMode = raw.areaMode === 'bounds' ? 'bounds' : 'multiplier';
    if (areaMode === 'multiplier') {
        const areaScale = Number(raw.areaScale);
        if (!Number.isFinite(areaScale) || areaScale <= 0 || areaScale > 20) {
            throw new Error('Area multiplier must be between 0.25 and 20.');
        }

        if (!hasViewport) {
            throw new Error('Map viewport is not ready.');
        }

        return {
            format: 'png',
            resolutionScale,
            areaMode: 'multiplier',
            areaScale,
        };
    }

    const nwLat = Number(raw.nwLat);
    const nwLng = Number(raw.nwLng);
    const seLat = Number(raw.seLat);
    const seLng = Number(raw.seLng);

    if (!Number.isFinite(nwLat) || nwLat < -90 || nwLat > 90) {
        throw new Error('NW latitude must be between -90 and 90.');
    }
    if (!Number.isFinite(seLat) || seLat < -90 || seLat > 90) {
        throw new Error('SE latitude must be between -90 and 90.');
    }
    if (!Number.isFinite(nwLng) || nwLng < -180 || nwLng > 180) {
        throw new Error('NW longitude must be between -180 and 180.');
    }
    if (!Number.isFinite(seLng) || seLng < -180 || seLng > 180) {
        throw new Error('SE longitude must be between -180 and 180.');
    }
    if (nwLat <= seLat) {
        throw new Error('NW latitude must be greater than SE latitude.');
    }
    if (seLng <= nwLng) {
        throw new Error('SE longitude must be greater than NW longitude.');
    }

    return {
        format: 'png',
        resolutionScale,
        areaMode: 'bounds',
        nwLat,
        nwLng,
        seLat,
        seLng,
    };
}

export function computeExportViewport(params) {
    const baseZoom = params.baseZoom;
    const exportZoom = baseZoom + Math.log2(params.resolutionScale);

    if (params.areaMode === 'bounds') {
        const nwPt = params.projectFn(params.nwLat, params.nwLng, exportZoom);
        const sePt = params.projectFn(params.seLat, params.seLng, exportZoom);
        const width = Math.max(1, Math.round(sePt.x - nwPt.x));
        const height = Math.max(1, Math.round(sePt.y - nwPt.y));

        return {
            baseZoom,
            exportZoom,
            resolutionScale: params.resolutionScale,
            minX: nwPt.x,
            minY: nwPt.y,
            maxX: nwPt.x + width,
            maxY: nwPt.y + height,
            width,
            height,
        };
    }

    const viewportSize = {
        x: params.viewportBounds.max.x - params.viewportBounds.min.x,
        y: params.viewportBounds.max.y - params.viewportBounds.min.y,
    };
    const centerBase = {
        x: (params.viewportBounds.min.x + params.viewportBounds.max.x) / 2,
        y: (params.viewportBounds.min.y + params.viewportBounds.max.y) / 2,
    };
    const width = Math.max(1, Math.round(viewportSize.x * params.areaScale * params.resolutionScale));
    const height = Math.max(1, Math.round(viewportSize.y * params.areaScale * params.resolutionScale));
    const centerX = centerBase.x * params.resolutionScale;
    const centerY = centerBase.y * params.resolutionScale;
    const minX = centerX - width / 2;
    const minY = centerY - height / 2;

    return {
        baseZoom,
        exportZoom,
        resolutionScale: params.resolutionScale,
        minX,
        minY,
        maxX: minX + width,
        maxY: minY + height,
        width,
        height,
    };
}

export function computeTileGrid(params) {
    const tileSizeX = params.tileSizeX || 256;
    const tileSizeY = params.tileSizeY || 256;
    const minZoom = typeof params.minZoom === 'number' ? params.minZoom : 0;
    const maxZoom = typeof params.maxZoom === 'number' ? params.maxZoom : 18;
    const tileZoom = Math.min(maxZoom, Math.max(minZoom, Math.ceil(params.exportZoom)));
    const zoomScale = Math.pow(2, params.exportZoom - tileZoom);
    const worldTileCount = Math.pow(2, tileZoom);

    const tileSpaceMinX = params.minX / zoomScale;
    const tileSpaceMinY = params.minY / zoomScale;
    const tileSpaceMaxX = params.maxX / zoomScale;
    const tileSpaceMaxY = params.maxY / zoomScale;

    const tileMinX = Math.floor(tileSpaceMinX / tileSizeX);
    const tileMaxX = Math.floor((tileSpaceMaxX - 1e-6) / tileSizeX);
    const tileMinY = Math.floor(tileSpaceMinY / tileSizeY);
    const tileMaxY = Math.floor((tileSpaceMaxY - 1e-6) / tileSizeY);

    const tiles = [];
    for (let ty = tileMinY; ty <= tileMaxY; ty++) {
        if (ty < 0 || ty >= worldTileCount) {
            continue;
        }
        for (let tx = tileMinX; tx <= tileMaxX; tx++) {
            const wrappedX = params.noWrap
                ? tx
                : (((tx % worldTileCount) + worldTileCount) % worldTileCount);
            if (wrappedX < 0 || wrappedX >= worldTileCount) {
                continue;
            }
            const dx = tx * tileSizeX * zoomScale - params.minX;
            const dy = ty * tileSizeY * zoomScale - params.minY;
            const dw = tileSizeX * zoomScale;
            const dh = tileSizeY * zoomScale;

            tiles.push({
                tx,
                ty,
                urlX: wrappedX,
                urlY: ty,
                dx,
                dy,
                dw,
                dh,
            });
        }
    }

    return {
        tileZoom,
        zoomScale,
        worldTileCount,
        tiles,
    };
}

function buildTileUrl(tileLayer, coords, tileZoom, worldTileCount) {
    const opts = tileLayer.options || {};
    const maxZoom = typeof opts.maxZoom === 'number' ? opts.maxZoom : 18;
    const zoomOffset = typeof opts.zoomOffset === 'number' ? opts.zoomOffset : 0;
    const baseZoom = opts.zoomReverse ? (maxZoom - tileZoom) : tileZoom;
    const z = baseZoom + zoomOffset;
    const subdomain = typeof tileLayer._getSubdomain === 'function'
        ? tileLayer._getSubdomain({ x: coords.urlX, y: coords.urlY })
        : '';
    const invertedY = (worldTileCount - 1) - coords.urlY;
    const data = Object.assign({}, opts, {
        r: '',
        s: subdomain,
        x: coords.urlX,
        y: opts.tms ? invertedY : coords.urlY,
        '-y': invertedY,
        z,
    });

    const url = leaflet.Util.template(tileLayer._url, data);
    const separator = url.indexOf('?') !== -1 ? '&' : '?';
    return `${url}${separator}cache=${Date.now()}`;
}

function loadTileImage(url, errorTileUrl) {
    return new Promise((resolve) => {
        const im = new window.Image();
        let triedErrorTile = false;
        im.crossOrigin = '';
        im.onload = () => resolve(im);
        im.onerror = () => {
            if (errorTileUrl && !triedErrorTile) {
                triedErrorTile = true;
                im.src = errorTileUrl;
            } else {
                resolve(null);
            }
        };
        im.src = url;
    });
}

async function renderTileLayer(ctx, tileLayer, viewport) {
    if (!tileLayer || !tileLayer._url) {
        return;
    }

    const tileSize = typeof tileLayer.getTileSize === 'function'
        ? tileLayer.getTileSize()
        : { x: 256, y: 256 };

    const grid = computeTileGrid({
        minX: viewport.minX,
        minY: viewport.minY,
        maxX: viewport.maxX,
        maxY: viewport.maxY,
        exportZoom: viewport.exportZoom,
        minZoom: tileLayer.options.minZoom,
        maxZoom: tileLayer.options.maxZoom,
        tileSizeX: tileSize.x,
        tileSizeY: tileSize.y,
        noWrap: Boolean(tileLayer.options.noWrap),
    });

    if (grid.tiles.length > MAX_TILE_COUNT) {
        throw new Error(
            `Export requires ${grid.tiles.length} map tiles (limit is ${MAX_TILE_COUNT}). Reduce the export area or resolution.`
        );
    }

    const loadedTiles = new Array(grid.tiles.length);
    let nextIndex = 0;

    const worker = async () => {
        while (nextIndex < grid.tiles.length) {
            const idx = nextIndex++;
            const tile = grid.tiles[idx];
            const url = buildTileUrl(tileLayer, tile, grid.tileZoom, grid.worldTileCount);
            const img = await loadTileImage(url, tileLayer.options.errorTileUrl);
            loadedTiles[idx] = { tile, img };
        }
    };

    const workerCount = Math.min(TILE_LOAD_CONCURRENCY, grid.tiles.length);
    await Promise.all(Array.from({ length: workerCount }, worker));

    for (const entry of loadedTiles) {
        if (!entry || !entry.img) {
            continue;
        }
        const { tile, img } = entry;
        const left = Math.floor(tile.dx);
        const top = Math.floor(tile.dy);
        const right = Math.ceil(tile.dx + tile.dw);
        const bottom = Math.ceil(tile.dy + tile.dh);
        ctx.drawImage(img, left, top, right - left, bottom - top);
    }
}

function renderTracks(ctx, map, tracks, viewport) {
    for (const track of tracks) {
        if (!track.visible || !track.points || track.points.length === 0) {
            continue;
        }

        const lineOpts = track.line.options;
        const weight = Number(lineOpts.weight) * viewport.resolutionScale;
        const opacity = Number(lineOpts.opacity);
        const pad = weight + 2;

        let minPtX = Infinity;
        let minPtY = Infinity;
        let maxPtX = -Infinity;
        let maxPtY = -Infinity;
        const projected = [];

        for (const ll of track.points) {
            const pt = map.project(ll, viewport.exportZoom);
            const x = pt.x - viewport.minX;
            const y = pt.y - viewport.minY;
            if (x < minPtX) { minPtX = x; }
            if (y < minPtY) { minPtY = y; }
            if (x > maxPtX) { maxPtX = x; }
            if (y > maxPtY) { maxPtY = y; }
            projected.push({ x, y });
        }

        if (maxPtX < -pad || minPtX > viewport.width + pad
            || maxPtY < -pad || minPtY > viewport.height + pad) {
            continue;
        }

        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < projected.length; i++) {
            const p = projected[i];
            if (i === 0) {
                ctx.moveTo(p.x, p.y);
            } else {
                ctx.lineTo(p.x, p.y);
            }
        }

        if (lineOpts.stroke !== false && weight > 0) {
            ctx.globalAlpha = opacity;
            ctx.lineWidth = weight;
            ctx.strokeStyle = lineOpts.color;
            ctx.lineCap = lineOpts.lineCap || 'round';
            ctx.lineJoin = lineOpts.lineJoin || 'round';
            ctx.stroke();
        }
        ctx.restore();
    }
}

function renderImageMarkers(ctx, map, imageMarkers, viewport) {
    for (const marker of imageMarkers) {
        const opts = marker.options;
        const pt = map.project(marker.getLatLng(), viewport.exportZoom);
        const x = pt.x - viewport.minX;
        const y = pt.y - viewport.minY;
        const radius = Math.max(1, Number(opts.radius) * viewport.resolutionScale);
        const weight = Number(opts.weight) * viewport.resolutionScale;
        const pad = radius + weight + 2;

        if (x < -pad || x > viewport.width + pad || y < -pad || y > viewport.height + pad) {
            continue;
        }

        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2, false);

        if (opts.fill !== false) {
            ctx.globalAlpha = typeof opts.fillOpacity === 'number' ? opts.fillOpacity : 0.2;
            ctx.fillStyle = opts.fillColor || opts.color;
            ctx.fill();
        }

        if (opts.stroke !== false && weight > 0) {
            ctx.globalAlpha = Number(opts.opacity);
            ctx.lineWidth = weight;
            ctx.strokeStyle = opts.color;
            ctx.stroke();
        }
        ctx.restore();
    }
}

export async function exportMapToPng(gpxMap, rawOptions) {
    const validated = validateExportOptions(rawOptions, true);
    const viewport = computeExportViewport(Object.assign({}, validated, {
        baseZoom: gpxMap.map.getZoom(),
        viewportBounds: gpxMap.map.getPixelBounds(),
        projectFn: (lat, lng, zoom) => gpxMap.map.project([lat, lng], zoom),
    }));

    if (viewport.width > MAX_CANVAS_SIDE || viewport.height > MAX_CANVAS_SIDE
        || (viewport.width * viewport.height) > MAX_CANVAS_PIXELS) {
        throw new Error(
            `Export size ${viewport.width}x${viewport.height} exceeds browser canvas limits. Reduce area or resolution multiplier.`
        );
    }

    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        throw new Error('Could not initialize export canvas context.');
    }

    if (gpxMap.options.theme !== 'No map' && gpxMap.mapTiles) {
        await renderTileLayer(ctx, gpxMap.mapTiles, viewport);
    }

    renderTracks(ctx, gpxMap.map, gpxMap.tracks, viewport);
    renderImageMarkers(ctx, gpxMap.map, gpxMap.imageMarkers, viewport);

    const blob = await new Promise((resolve) => {
        canvas.toBlob(resolve, 'image/png');
    });
    if (!blob) {
        throw new Error('Failed to encode PNG image.');
    }

    return {
        blob,
        width: viewport.width,
        height: viewport.height,
    };
}
