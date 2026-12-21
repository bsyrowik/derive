export const AVAILABLE_THEMES = [
    'CartoDB.DarkMatter',
    'CartoDB.DarkMatterNoLabels',
    'CartoDB.Positron',
    'CartoDB.PositronNoLabels',
    'CartoDB.Voyager',
    'Esri.WorldImagery',
    'OpenStreetMap.Mapnik',
    'OpenTopoMap',
    'Stadia.StamenTerrain',
    'Stadia.StamenTerrainBackground',
    'Stadia.StamenToner',
    'Stadia.StamenTonerLite',
    'Stadia.StamenTonerBackground',
    'Stadia.StamenWatercolor',
    'CyclOSM',
    'No map',
];

export const BUILTIN_ACTIVITY_TYPES = [
    { key: 'running', label: 'Running', defaultColor: '#ff0000' },
    { key: 'hiking', label: 'Hiking', defaultColor: '#ffc0cb' },
    { key: 'swimming', label: 'Swimming', defaultColor: '#0000ff' },
    { key: 'cycling', label: 'Cycling', defaultColor: '#00ff00' },
];

const KNOWN_ACTIVITY_COLORS = {
    running: '#ff0000',
    run: '#ff0000',
    hiking: '#ffc0cb',
    hike: '#ffc0cb',
    walking: '#ffc0cb',
    walk: '#ffc0cb',
    swimming: '#0000ff',
    swim: '#0000ff',
    cycling: '#00ff00',
    ride: '#00ff00',
    biking: '#00ff00',
    bike: '#00ff00',
};

const LEGACY_KEY_MAP = {
    run: 'running',
    hike: 'hiking',
    swim: 'swimming',
    ride: 'cycling',
};

export const DEFAULT_OPTIONS = {
    theme: 'CartoDB.DarkMatter',
    lineOptions: {
        color: '#0cb1e8',
        weight: 1,
        opacity: 0.5,
        smoothFactor: 1,
        overrideExisting: true,
        detectColors: true,
    },
    activityOptions: {
        running: {
            color: '#ff0000',
            weight: 1,
            opacity: 0.5,
        },
        hiking: {
            color: '#ffc0cb',
            weight: 1,
            opacity: 0.5,
        },
        swimming: {
            color: '#0000ff',
            weight: 1,
            opacity: 0.5,
        },
        cycling: {
            color: '#00ff00',
            weight: 1,
            opacity: 0.5,
        },
    },
    activityOrder: BUILTIN_ACTIVITY_TYPES.map(activity => activity.key),
    markerOptions: {
        color: '#00ff00',
        weight: 3,
        radius: 5,
        opacity: 0.5,
    },
};

function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeHexColor(value, fallback) {
    if (typeof value !== 'string') {
        return fallback;
    }

    const trimmed = value.trim();
    if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
        return trimmed.toLowerCase();
    }

    if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
        const r = trimmed[1];
        const g = trimmed[2];
        const b = trimmed[3];
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }

    return fallback;
}

export function normalizeNumber(value, min, max, fallback) {
    if (value === '' || value === null || value === undefined || typeof value === 'boolean') {
        return fallback;
    }

    const num = Number(value);
    if (!Number.isFinite(num)) {
        return fallback;
    }

    return Math.min(max, Math.max(min, num));
}

function normalizeStyle(raw, defaults) {
    const src = isPlainObject(raw) ? raw : {};
    return {
        color: normalizeHexColor(src.color, defaults.color),
        weight: normalizeNumber(src.weight, 1, 100, defaults.weight),
        opacity: normalizeNumber(src.opacity, 0, 1, defaults.opacity),
    };
}

export function getDefaultActivityStyle(activityKey, lineOptions) {
    const baseLine = isPlainObject(lineOptions) ? lineOptions : DEFAULT_OPTIONS.lineOptions;
    const builtinDefault = DEFAULT_OPTIONS.activityOptions[activityKey];
    if (builtinDefault) {
        return Object.assign({}, builtinDefault);
    }

    return {
        color: KNOWN_ACTIVITY_COLORS[activityKey] || baseLine.color,
        weight: baseLine.weight,
        opacity: baseLine.opacity,
    };
}

function normalizeActivityOrder(rawOrder, activityOptions) {
    const result = [];
    const seen = new Set();

    const addKey = (rawKey) => {
        if (typeof rawKey !== 'string') {
            return;
        }
        let key = rawKey.trim().toLowerCase();
        if (!key) {
            return;
        }
        if (LEGACY_KEY_MAP[key]) {
            key = LEGACY_KEY_MAP[key];
        }
        if (!seen.has(key)) {
            seen.add(key);
            result.push(key);
        }
    };

    if (Array.isArray(rawOrder)) {
        for (const rawKey of rawOrder) {
            addKey(rawKey);
        }
    }

    for (const activity of BUILTIN_ACTIVITY_TYPES) {
        addKey(activity.key);
    }

    if (isPlainObject(activityOptions)) {
        for (const key of Object.keys(activityOptions)) {
            addKey(key);
        }
    }

    return result;
}

export function normalizeOptions(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const rawLine = isPlainObject(src.lineOptions) ? src.lineOptions : {};
    const rawActivities = isPlainObject(src.activityOptions) ? src.activityOptions : {};
    const rawMarker = isPlainObject(src.markerOptions) ? src.markerOptions : {};

    const hasActivityOptions = isPlainObject(src.activityOptions);
    const lineStyle = normalizeStyle(rawLine, DEFAULT_OPTIONS.lineOptions);
    const lineOptions = {
        color: lineStyle.color,
        weight: lineStyle.weight,
        opacity: lineStyle.opacity,
        smoothFactor: normalizeNumber(
            rawLine.smoothFactor,
            0,
            100,
            DEFAULT_OPTIONS.lineOptions.smoothFactor
        ),
        overrideExisting: (hasActivityOptions && typeof rawLine.overrideExisting === 'boolean')
            ? rawLine.overrideExisting
            : DEFAULT_OPTIONS.lineOptions.overrideExisting,
        detectColors: typeof rawLine.detectColors === 'boolean'
            ? rawLine.detectColors
            : DEFAULT_OPTIONS.lineOptions.detectColors,
    };

    const activityOptions = {};
    for (const activity of BUILTIN_ACTIVITY_TYPES) {
        activityOptions[activity.key] = normalizeStyle(
            rawActivities[activity.key],
            DEFAULT_OPTIONS.activityOptions[activity.key]
        );
    }

    for (const rawKey of Object.keys(rawActivities)) {
        const normalizedKey = String(rawKey).trim().toLowerCase();
        if (!normalizedKey) {
            continue;
        }

        const mappedLegacy = LEGACY_KEY_MAP[normalizedKey];
        if (mappedLegacy) {
            if (!isPlainObject(rawActivities[mappedLegacy])) {
                activityOptions[mappedLegacy] = normalizeStyle(
                    rawActivities[rawKey],
                    DEFAULT_OPTIONS.activityOptions[mappedLegacy]
                );
            }
            continue;
        }

        if (!Object.prototype.hasOwnProperty.call(activityOptions, normalizedKey)) {
            activityOptions[normalizedKey] = normalizeStyle(
                rawActivities[rawKey],
                getDefaultActivityStyle(normalizedKey, lineOptions)
            );
        }
    }

    const activityOrder = normalizeActivityOrder(src.activityOrder, activityOptions);
    const markerStyle = normalizeStyle(rawMarker, DEFAULT_OPTIONS.markerOptions);

    return {
        theme: AVAILABLE_THEMES.includes(src.theme) ? src.theme : DEFAULT_OPTIONS.theme,
        lineOptions,
        activityOptions,
        activityOrder,
        markerOptions: {
            color: markerStyle.color,
            weight: markerStyle.weight,
            opacity: markerStyle.opacity,
            radius: normalizeNumber(
                rawMarker.radius,
                1,
                100,
                DEFAULT_OPTIONS.markerOptions.radius
            ),
        },
    };
}

export function getTrackActivityType(track) {
    if (track && track.activityType) {
        const normalized = String(track.activityType).trim().toLowerCase();
        if (normalized) {
            return normalized;
        }
    }

    if (track && track.filename) {
        if (/-(Hike|Walk)\.gpx(\.gz)?$/i.test(track.filename)) {
            return 'hiking';
        }
        if (/-Run\.gpx(\.gz)?$/i.test(track.filename)) {
            return 'running';
        }
        if (/-Ride\.gpx(\.gz)?$/i.test(track.filename)) {
            return 'cycling';
        }
        if (/-Swim\.gpx(\.gz)?$/i.test(track.filename)) {
            return 'swimming';
        }
    }

    return null;
}

export function formatActivityLabel(key) {
    const builtin = BUILTIN_ACTIVITY_TYPES.find(a => a.key === key);
    if (builtin) {
        return builtin.label;
    }

    return String(key)
        .split(/[\s_-]+/)
        .filter(Boolean)
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
}

export function getAvailableActivityTypes(tracks, opts) {
    const normalized = normalizeOptions(opts);
    const seen = new Set();
    const result = [];

    const addActivity = (key, label) => {
        if (!key || seen.has(key)) {
            return;
        }
        seen.add(key);
        result.push({
            key,
            label: label || formatActivityLabel(key),
        });
    };

    for (const builtin of BUILTIN_ACTIVITY_TYPES) {
        addActivity(builtin.key, builtin.label);
    }

    if (Array.isArray(tracks)) {
        for (const track of tracks) {
            const activity = getTrackActivityType(track);
            if (activity) {
                addActivity(activity);
            }
        }
    }

    for (const key of Object.keys(normalized.activityOptions)) {
        addActivity(key);
    }

    return result;
}

export function getOrderedActivityTypes(tracks, opts) {
    const normalized = normalizeOptions(opts);
    const available = getAvailableActivityTypes(tracks, normalized);
    const byKey = new Map(available.map(a => [a.key, a]));
    const result = [];
    const seen = new Set();

    for (const key of normalized.activityOrder) {
        if (byKey.has(key) && !seen.has(key)) {
            seen.add(key);
            result.push(byKey.get(key));
        }
    }

    for (const activity of available) {
        if (!seen.has(activity.key)) {
            seen.add(activity.key);
            result.push(activity);
        }
    }

    return result;
}

export function sortTracksByActivityOrder(tracks, opts) {
    if (!Array.isArray(tracks)) {
        return [];
    }

    const normalized = normalizeOptions(opts);
    const orderMap = new Map();
    normalized.activityOrder.forEach((key, index) => {
        orderMap.set(key, index);
    });

    const getRank = (track) => {
        const activity = getTrackActivityType(track);
        if (!activity) {
            return -1;
        }
        if (orderMap.has(activity)) {
            return orderMap.get(activity);
        }
        return normalized.activityOrder.length;
    };

    return tracks
        .map((track, index) => ({ track, index, rank: getRank(track) }))
        .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.index - b.index))
        .map(entry => entry.track);
}

export function getTrackStyle(track, opts) {
    const normalized = normalizeOptions(opts);
    const activity = getTrackActivityType(track);

    if (normalized.lineOptions.detectColors && activity) {
        if (normalized.activityOptions[activity]) {
            return Object.assign({}, normalized.activityOptions[activity]);
        }
        return getDefaultActivityStyle(activity, normalized.lineOptions);
    }

    return {
        color: normalized.lineOptions.color,
        weight: normalized.lineOptions.weight,
        opacity: normalized.lineOptions.opacity,
    };
}

export function serializeOptions(opts) {
    return JSON.stringify(normalizeOptions(opts), null, 2);
}

function validateStyleFields(styleObj, label) {
    if (!isPlainObject(styleObj)) {
        throw new Error(`Invalid "${label}" section: expected an object.`);
    }

    if (styleObj.color !== undefined && normalizeHexColor(styleObj.color, null) === null) {
        throw new Error(`Invalid color in "${label}": ${styleObj.color}`);
    }

    for (const numField of ['weight', 'opacity', 'radius', 'smoothFactor']) {
        if (styleObj[numField] !== undefined) {
            const val = styleObj[numField];
            if (typeof val === 'boolean' || val === '' || val === null || !Number.isFinite(Number(val))) {
                throw new Error(`Invalid ${numField} in "${label}": ${val}`);
            }
        }
    }
}

export function parseConfigText(text) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (err) {
        throw new Error(`Invalid JSON file: ${err.message}`);
    }

    if (!isPlainObject(parsed)) {
        throw new Error('Config file must contain a JSON object.');
    }

    const expectedKeys = ['theme', 'lineOptions', 'activityOptions', 'activityOrder', 'markerOptions'];
    const hasAnyExpectedKey = expectedKeys.some(k => Object.prototype.hasOwnProperty.call(parsed, k));
    if (!hasAnyExpectedKey) {
        throw new Error('Config file does not contain any recognized settings.');
    }

    if (parsed.theme !== undefined && !AVAILABLE_THEMES.includes(parsed.theme)) {
        throw new Error(`Unknown theme: ${parsed.theme}`);
    }

    if (parsed.lineOptions !== undefined) {
        validateStyleFields(parsed.lineOptions, 'lineOptions');
    }

    if (parsed.markerOptions !== undefined) {
        validateStyleFields(parsed.markerOptions, 'markerOptions');
    }

    if (parsed.activityOptions !== undefined) {
        if (!isPlainObject(parsed.activityOptions)) {
            throw new Error('Invalid "activityOptions" section: expected an object.');
        }

        for (const key of Object.keys(parsed.activityOptions)) {
            if (parsed.activityOptions[key] !== undefined) {
                validateStyleFields(
                    parsed.activityOptions[key],
                    `activityOptions.${key}`
                );
            }
        }
    }

    if (parsed.activityOrder !== undefined) {
        if (!Array.isArray(parsed.activityOrder)
            || parsed.activityOrder.some(k => typeof k !== 'string')) {
            throw new Error('Invalid "activityOrder" section: expected an array of strings.');
        }
    }

    return normalizeOptions(parsed);
}
