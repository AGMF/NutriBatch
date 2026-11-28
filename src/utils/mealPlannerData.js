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
        supabase
            .from("recipes")
            .select("id, name_key, yield_factor")
            .in("id", recipeIds),
        supabase
            .from("recipe_ingredients")
            .select("recipe_id, ingredient_id, quantity_grams")
            .in("recipe_id", recipeIds),
        supabase
            .from("recipe_meal_roles")
            .select("recipe_id, meal_role_id, weight_override")
            .in("recipe_id", recipeIds),
        supabase.from("meal_roles").select("id, code_key, default_weight"),
    ]);

    const firstError =
        recipeRes.error ||
        linksRes.error ||
        roleLinksRes.error ||
        rolesRes.error;
    if (firstError) throw firstError;

    const recipeRows = recipeRes.data ?? [];
    const links = linksRes.data ?? [];

    const ingredientIds = [...new Set(links.map((l) => l.ingredient_id))];
    let ingredients = [];
    if (ingredientIds.length > 0) {
        const { data, error: ingError } = await supabase
            .from("ingredients")
            .select("id, calories_100g, proteins_100g, carbs_100g, fats_100g")
            .in("id", ingredientIds);
        if (ingError) throw ingError;
        ingredients = data ?? [];
    }

    const ingredientsById = new Map(ingredients.map((i) => [i.id, i]));
    const mealRolesById = new Map((rolesRes.data ?? []).map((r) => [r.id, r]));
    const linksByRecipe = groupBy(links, "recipe_id");
    const roleLinksByRecipe = groupBy(roleLinksRes.data ?? [], "recipe_id");

    return recipeRows.map((row) =>
        buildRecipe(
            row,
            linksByRecipe.get(row.id) ?? [],
            ingredientsById,
            roleLinksByRecipe.get(row.id) ?? [],
            mealRolesById,
        ));
};
