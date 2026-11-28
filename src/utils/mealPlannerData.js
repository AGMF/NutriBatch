import { buildRecipe } from "./mealPlanner.js";

const groupBy = (rows, key) => {
    const map = new Map();
    for (const row of rows) {
        const k = row[key];
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(row);
    }
    return map;
};

export const loadRecipesForPlan = async (supabase, recipeIds) => {
    if (!Array.isArray(recipeIds) || recipeIds.length === 0) return [];

    const [recipeRes, linksRes, roleLinksRes, rolesRes] = await Promise.all([
        supabase.from("recipes").select("id, name_key, yield_factor").in("id", recipeIds),
        supabase.from("recipe_ingredients")
            .select("recipe_id, ingredient_id, quantity_grams")
            .in("recipe_id", recipeIds),
        supabase.from("recipe_meal_roles")
            .select("recipe_id, meal_role_id, weight_override")
            .in("recipe_id", recipeIds),
        supabase.from("meal_roles").select("id, code_key, default_weight"),
    ]);

    const firstError =
        recipeRes.error || linksRes.error || roleLinksRes.error || rolesRes.error;
    if (firstError) throw firstError;

    const links = linksRes.data ?? [];
    const ingredientIds = [...new Set(links.map((l) => l.ingredient_id))];

    let ingredients = [];
    if (ingredientIds.length > 0) {
        const { data, error } = await supabase
            .from("ingredients")
            .select(
                `id, code_key, unit, calories_100g, proteins_100g, carbs_100g, fats_100g,
                is_purchasable,
                packages:ingredient_packages(package_amount, package_unit, is_default)`,
            )
            .in("id", ingredientIds);
        if (error) throw error;
        ingredients = data ?? [];
    }

    const ingredientsById = new Map(ingredients.map((i) => [i.id, i]));
    const mealRolesById = new Map((rolesRes.data ?? []).map((r) => [r.id, r]));
    const linksByRecipe = groupBy(links, "recipe_id");
    const roleLinksByRecipe = groupBy(roleLinksRes.data ?? [], "recipe_id");

    return (recipeRes.data ?? []).map((row) => {
        const recipe = buildRecipe(
            row,
            linksByRecipe.get(row.id) ?? [],
            ingredientsById,
            roleLinksByRecipe.get(row.id) ?? [],
            mealRolesById,
        );
        return {
            ...recipe,
            recipe_ingredients: (linksByRecipe.get(row.id) ?? []).map((link) => ({
                ...link,
                ingredients: ingredientsById.get(link.ingredient_id),
            })),
        };
    });
};

let _rulesCache = null;
export const loadPurchaseRules = async (supabase) => {
    if (_rulesCache) return _rulesCache;

    const [defaultsRes, conversionsRes] = await Promise.all([
        supabase.from("default_packages").select("base_unit, package_amount, package_unit"),
        supabase.from("unit_conversions").select("from_unit, to_unit, factor"),
	]);

    if (defaultsRes.error) throw defaultsRes.error;
    if (conversionsRes.error) throw conversionsRes.error;

    const defaultPackages = new Map(
        (defaultsRes.data ?? []).map((d) => [
            d.base_unit,
            {
                package_amount: Number(d.package_amount),
                package_unit: d.package_unit,
            },
        ]),
    );
    const conversions = new Map(
        (conversionsRes.data ?? []).map((c) => [
            `${c.from_unit}:${c.to_unit}`,
            Number(c.factor),
        ]),
    );

    _rulesCache = { defaultPackages, conversions };
    return _rulesCache;
};
