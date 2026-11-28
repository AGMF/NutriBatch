const GRAMS_PER_POUND   = 45359237 / 100000;
const GRAMS_PER_OUNCE   = GRAMS_PER_POUND / 16;
const ML_PER_GALLON     = 473176473 / 125000;
const ML_PER_QUART      = ML_PER_GALLON / 4;
const ML_PER_FLUID_OUNCE = ML_PER_QUART / 32;

const RULES = {
    metric: {
        mass: {
            small: { unit: "gram", factor: 1 },
            large: { unit: "kilogram", factor: 1 / 1000, threshold: 1000 },
        },
        volume: {
            small: { unit: "milliliter", factor: 1 },
            large: { unit: "liter", factor: 1 / 1000, threshold: 1000 },
        },
    },
    imperial: {
        mass: {
            small: { unit: "ounce", factor: 1 / GRAMS_PER_OUNCE },
            large: { unit: "pound", factor: 1 / GRAMS_PER_POUND, threshold: GRAMS_PER_POUND },
        },
        volume: {
            small: { unit: "fluid-ounce", factor: 1 / ML_PER_FLUID_OUNCE },
            large: { unit: "quart", factor: 1 / ML_PER_QUART, threshold: ML_PER_QUART },
        },
    },
};

const toCanonicalSmall = (qty, unit) => {
    switch (unit) {
        case "gram":       return { qty, unit: "gram" };
        case "kilogram":   return { qty: qty * 1000, unit: "gram" };
        case "milliliter": return { qty, unit: "milliliter" };
        case "liter":      return { qty: qty * 1000, unit: "milliliter" };
        default:           return { qty, unit };
    }
};

const formatInSystem = (smallQty, dimension, system, format) => {
    const rule = RULES[system][dimension];
    const useLarge = smallQty >= rule.large.threshold;
    const target = useLarge ? rule.large : rule.small;
    return format(target.unit, smallQty * target.factor, useLarge ? "short" : "narrow");
};

export const createMeasurementSystemResolver = (manifest) => {
    const systems = manifest.measurementSystems ?? {};
    const fallback = manifest.defaultMeasurementSystem ?? "metric";
    return (locale) => systems[locale] ?? fallback;
};

export const formatQuantity = (qty, unit, system, format) => {
    const small = toCanonicalSmall(qty, unit);
    if (small.unit !== "gram" && small.unit !== "milliliter") return `${qty} ${unit}`;

    const dimension = small.unit === "gram" ? "mass" : "volume";
    const metricDisplay = formatInSystem(small.qty, dimension, "metric", format);
    if (system !== "imperial") return metricDisplay;

    const imperialDisplay = formatInSystem(small.qty, dimension, "imperial", format);
    return `${metricDisplay} (${imperialDisplay})`;
};
