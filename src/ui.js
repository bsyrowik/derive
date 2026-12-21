import picoModal from 'picomodal';
import extractTracks from './track';
import Image from './image';
import {
    AVAILABLE_THEMES,
    getAvailableActivityTypes,
    getOrderedActivityTypes,
    getDefaultActivityStyle,
    normalizeOptions,
    normalizeHexColor,
    normalizeNumber,
    serializeOptions,
    parseConfigText,
} from './options';
import {
    validateExportOptions,
    computeExportViewport,
} from './export';

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const MODAL_CONTENT = {
    help: `
<h1>dérive</h1>
<h4>Drag and drop GPX/TCX/FIT/IGC/SKIZ files, folders of GPX files, or JPEG images here.</h4>
<p>If you use Strava, go to your
<a href="https://www.strava.com/athlete/delete_your_account">account download
page</a> and click "Request your archive". You'll get an email containing a ZIP
file of all the GPS tracks you've logged so far. This can take several hours.
</p>

<p>All processing happens in your browser. Your files will not be uploaded or
stored anywhere.</p>

<blockquote>
In a dérive one or more persons during a certain period drop their
relations, their work and leisure activities, and all their other
usual motives for movement and action, and let themselves be drawn by
the attractions of the terrain and the encounters they find there.<cite><a
href="http://library.nothingness.org/articles/SI/en/display/314">[1]</a></cite>
</blockquote>

<p>Code is available <a href="https://github.com/erik/derive">on GitHub</a>.</p>
`,

    exportImage: `
<h3>Export Image</h3>

<form id="export-settings">
    <div class="form-row">
        <label>Format:</label>
        <select name="format">
            <option selected value="png">PNG</option>
            <option value="svg">SVG (no background map)</option>
        </select>
    </div>

    <div class="form-row">
        <label></label>
        <input id="render-export" type="button" value="Render">
    </div>
</form>

<p id="export-output"></p>
`
};

function readFileEntry(fileEntry) {
    return new Promise((resolve, reject) => {
        fileEntry.file(resolve, reject);
    });
}

function readAllDirectoryEntries(directoryReader) {
    return new Promise((resolve, reject) => {
        const allEntries = [];
        const readNextBatch = () => {
            directoryReader.readEntries((entries) => {
                if (entries.length === 0) {
                    resolve(allEntries);
                } else {
                    allEntries.push(...entries);
                    readNextBatch();
                }
            }, reject);
        };
        readNextBatch();
    });
}

async function collectEntryFiles(entry, insideDirectory) {
    if (!entry) {
        return [];
    }

    if (entry.isFile) {
        const file = await readFileEntry(entry);
        if (insideDirectory && !/\.gpx(\.gz)?$/i.test(file.name)) {
            return [];
        }
        return [file];
    }

    if (entry.isDirectory) {
        const reader = entry.createReader();
        const childEntries = await readAllDirectoryEntries(reader);
        const nested = await Promise.all(
            childEntries.map(child => collectEntryFiles(child, true))
        );
        return nested.reduce((acc, list) => acc.concat(list), []);
    }

    return [];
}

// Adapted from: http://www.html5rocks.com/en/tutorials/file/dndfiles/
function handleFileSelect(map, evt) {
    evt.stopPropagation();
    evt.preventDefault();

    let tracks = [];
    // Must read dataTransfer.items synchronously before any await
    let items = Array.from(evt.dataTransfer.items || []);
    let entries = items
        .filter(item => item.kind === 'file' && typeof item.webkitGetAsEntry === 'function')
        .map(item => item.webkitGetAsEntry())
        .filter(Boolean);
    let fallbackFiles = Array.from(evt.dataTransfer.files || []);
    let modal = buildUploadModal(entries.length > 0 ? null : fallbackFiles.length);

    modal.show();

    const handleImage = async file => {
        const image = new Image(file);
        const hasGeolocationData = await image.hasGeolocationData();
        if (!hasGeolocationData) { throw 'No geolocation data'; }
        await map.addImage(image);
        modal.addSuccess();
    };

    const handleTrackFile = async (file) => {
        for (const track of await extractTracks(file)) {
            track.filename = file.name;
            tracks.push(track);
            map.addTrack(track);
            modal.addSuccess();
        }
    };

    const handleFile = async file => {
        try {
            if (/\.jpe?g$/i.test(file.name)) {
                return await handleImage(file);
            }
            return await handleTrackFile(file);
        } catch (err) {
            console.error(err);
            modal.addFailure({name: file.name, error: err});
        }
    };

    const resolveDroppedFiles = async () => {
        if (entries.length === 0) {
            return fallbackFiles;
        }
        const nested = await Promise.all(
            entries.map(entry => collectEntryFiles(entry, false))
        );
        return nested.reduce((acc, list) => acc.concat(list), []);
    };

    resolveDroppedFiles()
        .then((files) => {
            modal.setTotal(files.length);
            if (files.length === 0) {
                modal.finishedEmpty();
                return null;
            }
            return Promise.all(files.map(handleFile)).then(() => {
                map.applyTrackOrder();
                map.center();
                modal.finished();
            });
        })
        .catch((err) => {
            console.error(err);
            modal.addFailure({name: 'Dropped folder', error: err});
            modal.finished();
        });
}


function handleDragOver(evt) {
    evt.dataTransfer.dropEffect = 'copy';
    evt.stopPropagation();
    evt.preventDefault();
}


function buildUploadModal(initialNumFiles) {
    let numFiles = initialNumFiles;
    let numLoaded = 0;
    let failures = [];
    let getModalContent = () => {
        if (numFiles === null) {
            return `
                <h1>Scanning folders...</h1>
                <p>Looking for GPX files...</p>`;
        }
        let failureString = failures.length ? `, <span class='failures'>${failures.length} failed</span>` : '';
        return `
            <h1>Reading files...</h1>
            <p>${numLoaded} loaded${failureString} of <b>${numFiles}</b></p>`;
    };

    let modal = picoModal({
        content: getModalContent(),
        escCloses: false,
        overlayClose: false,
        overlayStyles: styles => {
            styles.opacity = 0.1;
        },
    });

    modal.afterCreate(() => {
        // Do not allow the modal to be closed before loading is complete.
        // PicoModal does not allow for native toggling
        modal.closeElem().style.display = 'none';
    });

    modal.afterClose(() => modal.destroy());

    // Override the content of the modal, without removing the close button.
    // PicoModal does not allow for native content overwriting.
    modal.setContent = body => {
        Array.from(modal.modalElem().childNodes).forEach(child => {
            if (child !== modal.closeElem()) {
                modal.modalElem().removeChild(child);
            }
        });

        modal.modalElem().insertAdjacentHTML('afterbegin', body);
    };

    modal.setTotal = total => {
        numFiles = total;
        modal.setContent(getModalContent());
    };

    modal.addFailure = failure => {
        failures.push(failure);
        modal.setContent(getModalContent());
    };

    modal.addSuccess = () => {
        numLoaded++;
        modal.setContent(getModalContent());
    };

    modal.finishedEmpty = () => {
        modal.setContent(`
            <h1>No GPX files found</h1>
            <p>No <code>.gpx</code> files were found in the dropped folder.</p>`);
        modal.closeElem().style.display = '';
        modal.options({
            escCloses: true,
            overlayClose: true,
        });
    };

    // Show any errors, or close modal if no errors occurred
    modal.finished = () => {
        if (failures.length === 0) {
            return modal.close();
        }

        let failedItems = failures.map(failure => `<li>${escapeHtml(failure.name)}</li>`);
        modal.setContent(`
            <h1>Files loaded</h1>
            <p>
                Loaded ${numLoaded},
                <span class="failures">
                    ${failures.length} failure${failures.length === 1 ? '' : 's'}:
                </span>
            </p>
            <ul class="failures">${failedItems.join('')}</ul>`);
        // enable all the methods of closing the window
        modal.closeElem().style.display = '';
        modal.options({
            escCloses: true,
            overlayClose: true,
        });
    };

    return modal;
}


export function buildSettingsModal(tracks, opts, updateCallback) {
    let currentOptions = normalizeOptions(opts);
    let selectedActivity = 'default';

    let getTargetStyle = (options, activityKey) => {
        if (activityKey === 'default') {
            return options.lineOptions;
        }
        return options.activityOptions[activityKey]
            || getDefaultActivityStyle(activityKey, options.lineOptions);
    };

    let renderActivityChoices = (options, activeKey) => {
        let available = getAvailableActivityTypes(tracks, options);
        let defaultSelected = activeKey === 'default' ? 'selected' : '';
        let items = [`<option value="default" ${defaultSelected}>Default (Other / Untyped)</option>`];
        for (let activity of available) {
            let selected = activity.key === activeKey ? 'selected' : '';
            items.push(
                `<option value="${escapeHtml(activity.key)}" ${selected}>${escapeHtml(activity.label)}</option>`
            );
        }
        return items.join('');
    };

    let renderLayerOrderItems = (options) => {
        let ordered = getOrderedActivityTypes(tracks, options);
        return ordered.map((activity, index) => {
            let style = options.activityOptions[activity.key]
                || getDefaultActivityStyle(activity.key, options.lineOptions);
            let upDisabled = index === 0 ? 'disabled' : '';
            let downDisabled = index === ordered.length - 1 ? 'disabled' : '';
            let keyAttr = escapeHtml(activity.key);
            return `
                <div class="layer-order-row" data-activity-key="${keyAttr}">
                    <span class="layer-order-index">${index + 1}.</span>
                    <span class="layer-order-swatch" style="background-color: ${escapeHtml(style.color)};"></span>
                    <span class="layer-order-label">${escapeHtml(activity.label)}</span>
                    <button type="button" class="layer-order-btn" data-move="up" data-key="${keyAttr}" title="Draw earlier (lower)" ${upDisabled}>&uarr;</button>
                    <button type="button" class="layer-order-btn" data-move="down" data-key="${keyAttr}" title="Draw later (on top)" ${downDisabled}>&darr;</button>
                </div>`;
        }).join('');
    };

    let overrideExisting = currentOptions.lineOptions.overrideExisting ? 'checked' : '';
    let detect = currentOptions.lineOptions.detectColors ? 'checked' : '';
    let themes = AVAILABLE_THEMES.map(t => {
        let selected = (t === currentOptions.theme) ? 'selected' : '';
        return `<option ${selected} value="${t}">${t}</option>`;
    }).join('');

    let activityChoices = renderActivityChoices(currentOptions, selectedActivity);
    let layerOrderItems = renderLayerOrderItems(currentOptions);

    let initialStyle = getTargetStyle(currentOptions, selectedActivity);

    let modalContent = `
<h3>Options</h3>

<form id="settings">
    <span class="form-row">
        <label>Theme</label>
        <select name="theme">
            ${themes}
        </select>
    </span>

    <fieldset class="form-group">
        <legend>GPS Track Options</legend>

        <div class="row">
            <label>Activity Type</label>
            <select name="activityType">
                ${activityChoices}
            </select>
        </div>

        <div class="row">
            <label>Color</label>
            <input name="color" type="color" value="${initialStyle.color}">
        </div>

        <div class="row">
            <label>Opacity</label>
            <input name="opacity" type="range" min="0" max="1" step="0.01"
                value="${initialStyle.opacity}">
            <span id="opacity-value" class="range-value">${initialStyle.opacity}</span>
        </div>

        <div class="row">
            <label>Width</label>
            <input name="weight" type="number" min="1" max="100"
                value="${initialStyle.weight}">
        </div>

    </fieldset>

    <fieldset class="form-group">
        <legend>Track Layer Order</legend>
        <div class="layer-order-hint">Bottom (drawn first) &rarr; Top (overlaid last)</div>
        <div id="activity-layer-order" class="layer-order-list">
            ${layerOrderItems}
        </div>
    </fieldset>

    <fieldset class="form-group">
        <legend>Image Marker Options</legend>

        <div class="row">
            <label>Color</label>
            <input name="markerColor" type="color" value="${currentOptions.markerOptions.color}">
        </div>

        <div class="row">
            <label>Opacity</label>
            <input name="markerOpacity" type="range" min="0" max="1" step="0.01"
                value="${currentOptions.markerOptions.opacity}">
            <span id="marker-opacity-value" class="range-value">${currentOptions.markerOptions.opacity}</span>
        </div>

        <div class="row">
            <label>Width</label>
            <input name="markerWeight" type="number" min="1" max="100"
                value="${currentOptions.markerOptions.weight}">
        </div>

        <div class="row">
            <label>Radius</label>
            <input name="markerRadius" type="number" min="1" max="100"
                value="${currentOptions.markerOptions.radius}">
        </div>

    </fieldset>

    <span class="form-row">
        <label>Override existing tracks</label>
        <input name="overrideExisting" type="checkbox" ${overrideExisting}>
    </span>

    <span class="form-row">
        <label>Use per-activity track styles</label>
        <input name="detectColors" type="checkbox" ${detect}>
    </span>

    <div class="form-actions">
        <button type="button" id="apply-settings">Apply</button>
    </div>
    <div id="settings-status" class="config-status"></div>

    <fieldset class="form-group">
        <legend>Config File</legend>
        <div class="config-actions">
            <button type="button" id="download-config">Download Config</button>
            <button type="button" id="load-config">Load Config</button>
            <input type="file" id="config-file-input" accept=".json,application/json" style="display: none;">
        </div>
        <div id="config-status" class="config-status"></div>
    </fieldset>
</form>`;

    let modal = picoModal({
        content: modalContent,
        closeButton: true,
        escCloses: true,
        overlayClose: true,
        overlayStyles: (styles) => {
            styles.opacity = 0.1;
        },
    });

    let readInputsIntoOptions = (persistDynamicActivity) => {
        let form = document.getElementById('settings');
        if (!form) {
            return;
        }

        let elements = form.elements;
        currentOptions.theme = elements.theme.value;

        if (selectedActivity === 'default') {
            currentOptions.lineOptions.color = normalizeHexColor(
                elements.color.value,
                currentOptions.lineOptions.color
            );
            currentOptions.lineOptions.opacity = normalizeNumber(
                elements.opacity.value,
                0,
                1,
                currentOptions.lineOptions.opacity
            );
            currentOptions.lineOptions.weight = normalizeNumber(
                elements.weight.value,
                1,
                100,
                currentOptions.lineOptions.weight
            );
        } else {
            let existing = currentOptions.activityOptions[selectedActivity];
            let baseline = existing || getDefaultActivityStyle(selectedActivity, currentOptions.lineOptions);
            let nextColor = normalizeHexColor(elements.color.value, baseline.color);
            let nextOpacity = normalizeNumber(elements.opacity.value, 0, 1, baseline.opacity);
            let nextWeight = normalizeNumber(elements.weight.value, 1, 100, baseline.weight);
            let isModified = nextColor !== baseline.color
                || nextOpacity !== baseline.opacity
                || nextWeight !== baseline.weight;

            if (existing || persistDynamicActivity || isModified) {
                currentOptions.activityOptions[selectedActivity] = {
                    color: nextColor,
                    opacity: nextOpacity,
                    weight: nextWeight,
                };
            }
        }

        currentOptions.markerOptions.color = normalizeHexColor(
            elements.markerColor.value,
            currentOptions.markerOptions.color
        );
        currentOptions.markerOptions.opacity = normalizeNumber(
            elements.markerOpacity.value,
            0,
            1,
            currentOptions.markerOptions.opacity
        );
        currentOptions.markerOptions.weight = normalizeNumber(
            elements.markerWeight.value,
            1,
            100,
            currentOptions.markerOptions.weight
        );
        currentOptions.markerOptions.radius = normalizeNumber(
            elements.markerRadius.value,
            1,
            100,
            currentOptions.markerOptions.radius
        );

        currentOptions.lineOptions.overrideExisting = elements.overrideExisting.checked;
        currentOptions.lineOptions.detectColors = elements.detectColors.checked;
        currentOptions = normalizeOptions(currentOptions);
    };

    let syncTrackInputsFromOptions = () => {
        let form = document.getElementById('settings');
        if (!form) {
            return;
        }

        let elements = form.elements;
        let style = getTargetStyle(currentOptions, selectedActivity);
        elements.color.value = style.color;
        elements.opacity.value = style.opacity;
        elements.weight.value = style.weight;
        document.getElementById('opacity-value').textContent = style.opacity;
    };

    let syncLayerOrderList = () => {
        let listEl = document.getElementById('activity-layer-order');
        if (!listEl) {
            return;
        }
        listEl.innerHTML = renderLayerOrderItems(currentOptions);
    };

    let syncAllInputsFromOptions = () => {
        let form = document.getElementById('settings');
        if (!form) {
            return;
        }

        let elements = form.elements;
        elements.theme.value = currentOptions.theme;

        let availableKeys = getAvailableActivityTypes(tracks, currentOptions).map(a => a.key);
        if (selectedActivity !== 'default' && !availableKeys.includes(selectedActivity)) {
            selectedActivity = 'default';
        }
        elements.activityType.innerHTML = renderActivityChoices(currentOptions, selectedActivity);
        elements.activityType.value = selectedActivity;

        syncTrackInputsFromOptions();
        syncLayerOrderList();

        elements.markerColor.value = currentOptions.markerOptions.color;
        elements.markerOpacity.value = currentOptions.markerOptions.opacity;
        document.getElementById('marker-opacity-value').textContent =
            currentOptions.markerOptions.opacity;
        elements.markerWeight.value = currentOptions.markerOptions.weight;
        elements.markerRadius.value = currentOptions.markerOptions.radius;

        elements.overrideExisting.checked = currentOptions.lineOptions.overrideExisting;
        elements.detectColors.checked = currentOptions.lineOptions.detectColors;
    };

    let applyOptions = (persistDynamicActivity) => {
        readInputsIntoOptions(Boolean(persistDynamicActivity));
        updateCallback(normalizeOptions(currentOptions));
    };

    modal.afterClose((closedModal) => {
        applyOptions(false);
        closedModal.destroy();
    });

    modal.afterCreate(() => {
        let form = document.getElementById('settings');
        let elements = form.elements;
        let opacityValue = document.getElementById('opacity-value');
        let markerOpacityValue = document.getElementById('marker-opacity-value');
        let layerOrderEl = document.getElementById('activity-layer-order');
        let applyBtn = document.getElementById('apply-settings');
        let settingsStatusEl = document.getElementById('settings-status');
        let downloadBtn = document.getElementById('download-config');
        let loadBtn = document.getElementById('load-config');
        let fileInput = document.getElementById('config-file-input');
        let statusEl = document.getElementById('config-status');

        let handleApply = () => {
            applyOptions(true);
            settingsStatusEl.className = 'config-status';
            if (currentOptions.lineOptions.overrideExisting) {
                settingsStatusEl.textContent = 'Settings applied to map.';
            } else {
                settingsStatusEl.textContent =
                    'Settings saved (existing tracks unchanged because "Override existing tracks" is unchecked).';
            }
        };

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            handleApply();
        });

        applyBtn.addEventListener('click', handleApply);

        layerOrderEl.addEventListener('click', (e) => {
            let btn = e.target.closest('button[data-move][data-key]');
            if (!btn || btn.disabled) {
                return;
            }
            let key = btn.getAttribute('data-key');
            let direction = btn.getAttribute('data-move');
            let orderedKeys = getOrderedActivityTypes(tracks, currentOptions).map(a => a.key);
            let idx = orderedKeys.indexOf(key);
            if (idx === -1) {
                return;
            }
            let swapIdx = direction === 'up' ? idx - 1 : idx + 1;
            if (swapIdx < 0 || swapIdx >= orderedKeys.length) {
                return;
            }
            let tmp = orderedKeys[idx];
            orderedKeys[idx] = orderedKeys[swapIdx];
            orderedKeys[swapIdx] = tmp;
            currentOptions.activityOrder = orderedKeys;
            applyOptions(false);
            syncLayerOrderList();
        });

        elements.activityType.addEventListener('change', () => {
            readInputsIntoOptions(false);
            selectedActivity = elements.activityType.value;
            syncTrackInputsFromOptions();
        });

        elements.opacity.addEventListener('input', () => {
            opacityValue.textContent = elements.opacity.value;
            applyOptions(true);
        });

        elements.markerOpacity.addEventListener('input', () => {
            markerOpacityValue.textContent = elements.markerOpacity.value;
            applyOptions(false);
        });

        elements.color.addEventListener('input', () => {
            applyOptions(true);
            syncLayerOrderList();
        });
        elements.markerColor.addEventListener('input', () => applyOptions(false));

        for (let opt of ['weight']) {
            elements[opt].addEventListener('input', () => {
                if (elements[opt].value !== '') {
                    applyOptions(true);
                }
            });
        }

        for (let opt of ['markerWeight', 'markerRadius']) {
            elements[opt].addEventListener('input', () => {
                if (elements[opt].value !== '') {
                    applyOptions(false);
                }
            });
        }

        for (let opt of ['color', 'weight', 'opacity']) {
            elements[opt].addEventListener('change', () => applyOptions(true));
        }

        for (let opt of ['theme', 'markerColor', 'markerWeight', 'markerOpacity',
            'markerRadius', 'overrideExisting', 'detectColors']) {
            elements[opt].addEventListener('change', () => applyOptions(false));
        }

        downloadBtn.addEventListener('click', () => {
            readInputsIntoOptions(false);
            let json = serializeOptions(currentOptions);
            let blob = new Blob([json], { type: 'application/json' });
            let url = URL.createObjectURL(blob);
            let link = document.createElement('a');
            link.href = url;
            link.download = 'derive-config.json';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);

            statusEl.className = 'config-status';
            statusEl.textContent = 'Downloaded derive-config.json';
        });

        loadBtn.addEventListener('click', () => {
            fileInput.click();
        });

        fileInput.addEventListener('change', () => {
            let file = fileInput.files && fileInput.files[0];
            if (!file) {
                return;
            }

            let reader = new FileReader();
            reader.onload = () => {
                try {
                    currentOptions = parseConfigText(reader.result);
                    syncAllInputsFromOptions();
                    updateCallback(normalizeOptions(currentOptions));
                    statusEl.className = 'config-status';
                    statusEl.textContent = `Loaded settings from ${file.name}`;
                } catch (err) {
                    statusEl.className = 'config-status failures';
                    statusEl.textContent = err.message || 'Failed to load config file.';
                } finally {
                    fileInput.value = '';
                }
            };
            reader.onerror = () => {
                statusEl.className = 'config-status failures';
                statusEl.textContent = `Failed to read ${file.name}.`;
                fileInput.value = '';
            };
            reader.readAsText(file);
        });
    });


    return modal;
}

export function buildFilterModal(tracks, filters, finishCallback) {
    let maxDate = new Date().toISOString().split('T')[0];
    let modalContent = `
<h3>Filter Displayed Tracks</h3>

<form id="settings">
    <span class="form-row">
        <label for="minDate">Start date:</label>
        <input type="date" id="minDate" name="minDate"
            value="${filters.minDate || ''}"
            min="1990-01-01"
            max="${maxDate}">
    </span>

    <span class="form-row">
        <label for="maxDate">End date:</label>
        <input type="date" id="maxDate" name="maxDate"
            value="${filters.maxDate || ''}"
            min="1990-01-01"
            max="${maxDate}">
    </span>
</form>`;

    let modal = picoModal({
        content: modalContent,
        closeButton: true,
        escCloses: true,
        overlayClose: true,
        overlayStyles: (styles) => {
            styles.opacity = 0.1;
        },
    });

    modal.afterClose((modal) => {
        let elements = document.getElementById('settings').elements;
        let updated = Object.assign({}, filters);

        for (let key of ['minDate', 'maxDate']) {
            updated[key] = elements[key].value;
        }

        finishCallback(updated);
        modal.destroy();
    });

    return modal;
}

export function buildExportModal(leafletMap, selectedBounds, renderCallback) {
    let mapBounds = leafletMap.getBounds();
    let nw = mapBounds.getNorthWest();
    let se = mapBounds.getSouthEast();

    let clampLat = lat => Math.max(-85, Math.min(85, lat)).toFixed(6);
    let clampLng = lng => Math.max(-180, Math.min(180, lng)).toFixed(6);

    let hasPickedBounds = Boolean(
        selectedBounds
        && Number.isFinite(selectedBounds.nwLat)
        && Number.isFinite(selectedBounds.nwLng)
        && Number.isFinite(selectedBounds.seLat)
        && Number.isFinite(selectedBounds.seLng)
    );
    let initialNwLat = hasPickedBounds ? selectedBounds.nwLat : nw.lat;
    let initialNwLng = hasPickedBounds ? selectedBounds.nwLng : nw.lng;
    let initialSeLat = hasPickedBounds ? selectedBounds.seLat : se.lat;
    let initialSeLng = hasPickedBounds ? selectedBounds.seLng : se.lng;
    let multiplierSelected = hasPickedBounds ? '' : 'selected';
    let boundsSelected = hasPickedBounds ? 'selected' : '';
    let multiplierDisplay = hasPickedBounds ? 'style="display: none;"' : '';
    let boundsDisplay = hasPickedBounds ? '' : 'style="display: none;"';

    let modalContent = `
<h3>Export Image</h3>

<form id="export-settings">
    <div class="form-row">
        <label>Format:</label>
        <select name="format">
            <option selected value="png">PNG</option>
            <option value="svg">SVG (no background map)</option>
        </select>
    </div>

    <div id="png-export-options">
        <div class="form-row">
            <label>Resolution multiplier:</label>
            <input name="resolutionScale" type="number" min="0.25" max="16" step="0.25" value="1">
        </div>

        <div class="form-row">
            <label>Export area:</label>
            <select name="areaMode">
                <option ${multiplierSelected} value="multiplier">Viewport multiplier</option>
                <option ${boundsSelected} value="bounds">GPS coordinates (NW to SE)</option>
            </select>
        </div>

        <div id="export-area-multiplier-group" ${multiplierDisplay}>
            <div class="form-row">
                <label>Area multiplier:</label>
                <input name="areaScale" type="number" min="0.25" max="20" step="0.25" value="1">
            </div>
        </div>

        <fieldset id="export-area-bounds-group" class="form-group" ${boundsDisplay}>
            <legend>GPS Bounds (NW to SE)</legend>
            <div class="row">
                <label>NW latitude:</label>
                <input name="nwLat" type="number" step="0.000001" min="-90" max="90" value="${clampLat(initialNwLat)}">
            </div>
            <div class="row">
                <label>NW longitude:</label>
                <input name="nwLng" type="number" step="0.000001" min="-180" max="180" value="${clampLng(initialNwLng)}">
            </div>
            <div class="row">
                <label>SE latitude:</label>
                <input name="seLat" type="number" step="0.000001" min="-90" max="90" value="${clampLat(initialSeLat)}">
            </div>
            <div class="row">
                <label>SE longitude:</label>
                <input name="seLng" type="number" step="0.000001" min="-180" max="180" value="${clampLng(initialSeLng)}">
            </div>
        </fieldset>

        <div id="export-size-preview" class="export-preview"></div>
    </div>

    <div class="form-row">
        <label></label>
        <input id="render-export" type="button" value="Render">
    </div>
</form>

<p id="export-output"></p>`;

    let modal = picoModal({
        content: modalContent,
        closeButton: true,
        escCloses: true,
        overlayClose: true,
        overlayStyles: (styles) => {
            styles.opacity = 0.1;
        },
    });

    modal.afterClose((closedModal) => {
        let output = document.getElementById('export-output');
        if (output && output._exportUrl) {
            URL.revokeObjectURL(output._exportUrl);
            output._exportUrl = null;
        }
        closedModal.destroy();
    });

    modal.afterCreate(() => {
        let form = document.getElementById('export-settings');
        let elements = form.elements;
        let pngOptionsEl = document.getElementById('png-export-options');
        let multiplierGroupEl = document.getElementById('export-area-multiplier-group');
        let boundsGroupEl = document.getElementById('export-area-bounds-group');
        let previewEl = document.getElementById('export-size-preview');
        let outputEl = document.getElementById('export-output');
        let renderBtn = document.getElementById('render-export');

        let readExportForm = () => ({
            format: elements.format.value,
            resolutionScale: elements.resolutionScale.value,
            areaMode: elements.areaMode.value,
            areaScale: elements.areaScale.value,
            nwLat: elements.nwLat.value,
            nwLng: elements.nwLng.value,
            seLat: elements.seLat.value,
            seLng: elements.seLng.value,
        });

        let updateVisibilityAndPreview = () => {
            let isPng = elements.format.value === 'png';
            pngOptionsEl.style.display = isPng ? '' : 'none';

            if (!isPng) {
                return;
            }

            let isBounds = elements.areaMode.value === 'bounds';
            multiplierGroupEl.style.display = isBounds ? 'none' : '';
            boundsGroupEl.style.display = isBounds ? '' : 'none';

            try {
                let validated = validateExportOptions(readExportForm(), true);
                let viewport = computeExportViewport(Object.assign({}, validated, {
                    baseZoom: leafletMap.getZoom(),
                    viewportBounds: leafletMap.getPixelBounds(),
                    projectFn: (lat, lng, zoom) => leafletMap.project([lat, lng], zoom),
                }));
                previewEl.className = 'export-preview';
                previewEl.textContent = `Output size: ${viewport.width} x ${viewport.height} px`;
            } catch (err) {
                previewEl.className = 'export-preview failures';
                previewEl.textContent = err.message;
            }
        };

        let triggerRender = () => {
            let raw = readExportForm();
            try {
                let validated = validateExportOptions(raw, true);
                outputEl.innerHTML = 'Rendering <i class="fa fa-cog fa-spin"></i>';
                renderCallback(validated, outputEl);
            } catch (err) {
                outputEl.innerHTML = '';
                let span = document.createElement('span');
                span.className = 'failures';
                span.textContent = err.message;
                outputEl.appendChild(span);
            }
        };

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            triggerRender();
        });

        renderBtn.addEventListener('click', (e) => {
            e.preventDefault();
            triggerRender();
        });

        for (let field of ['format', 'resolutionScale', 'areaMode', 'areaScale',
            'nwLat', 'nwLng', 'seLat', 'seLng']) {
            elements[field].addEventListener('input', updateVisibilityAndPreview);
            elements[field].addEventListener('change', updateVisibilityAndPreview);
        }

        updateVisibilityAndPreview();
    });

    return modal;
}

export function showModal(type) {
    let modal = picoModal({
        content: MODAL_CONTENT[type],
        overlayStyles: (styles) => {
            styles.opacity = 0.01;
        },
    });

    modal.show();
    return modal;
}


const INTRO_MODAL_SEEN_KEY = 'intro-modal-seen';

export function initialize(map) {
    // We don't need to show the help modal every time, only the first
    // time the user sees the page.
    let displayIntroModal = true;

    if (window.sessionStorage.getItem(INTRO_MODAL_SEEN_KEY) !== null) {
        displayIntroModal = false;
    } else {
        window.sessionStorage.setItem(INTRO_MODAL_SEEN_KEY, 'true');
    }


    let modal = displayIntroModal ? showModal('help') : null;

    window.addEventListener('dragover', handleDragOver, false);
    window.addEventListener('drop', e => {
        if (displayIntroModal && !modal.destroyed) {
            modal.destroy();
            modal.destroyed = true;
        }
        handleFileSelect(map, e);
    }, false);
}
