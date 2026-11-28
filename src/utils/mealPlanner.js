const IDEAL_PORTION_GRAMS = 300;
const MIN_PORTION_GRAMS = 50;
const MAX_PORTION_GRAMS = 500;

const CARBS_LATENESS_WEIGHT = 0.8;
const KCAL_LATENESS_WEIGHT = 0.001;

const SAME_DAY_REPEAT_PENALTY = 3;
const USAGE_COUNT_PENALTY = 0.5;

const MIN_RECIPES_PER_MEAL_FALLBACK = 2;
const DIVERSITY_BONUS = 4;

const DEFAULT_MEAL_ROLE_WEIGHTS = {
	principal: 0.6,
	acompanhamento: 0.3,
	entrada: 0.15,
	salada: 0.15,
	sobremesa: 0.15,
};
const DEFAULT_MEAL_ROLE_WEIGHT = 0.2;

export const getCalories = (recipe) => Number(recipe?.calories_100g) || 0;
export const getProteins = (recipe) => Number(recipe?.proteins_100g) || 0;
export const getCarbs = (recipe) => Number(recipe?.carbs_100g) || 0;
export const getFats = (recipe) => Number(recipe?.fats_100g) || 0;

const computeRecipeMacros = (recipe, grams) => ({
	carbs: (getCarbs(recipe) * grams) / 100,
	proteins: (getProteins(recipe) * grams) / 100,
	fats: (getFats(recipe) * grams) / 100,
});

const getRecipeMealRoles = (recipe) => {
	const raw = recipe?.meal_roles ?? [];
	const result = [];
	for (const entry of raw) {
		if (typeof entry === "string") {
			result.push({
				code_key: entry,
				weight: DEFAULT_MEAL_ROLE_WEIGHTS[entry] ?? DEFAULT_MEAL_ROLE_WEIGHT,
			});
			continue;
		}
		if (entry?.code_key) {
			const fallback = DEFAULT_MEAL_ROLE_WEIGHTS[entry.code_key] ?? DEFAULT_MEAL_ROLE_WEIGHT;
			const w = Number(entry.weight);
			result.push({
				code_key: entry.code_key,
				weight: w > 0 ? w : fallback,
			});
		}
	}
	return result;
};

const collectMealRoles = (recipes) => {
	const set = new Set();
	for (const recipe of recipes)
		for (const role of getRecipeMealRoles(recipe)) set.add(role.code_key);
	return set;
};

const getEffectiveWeight = (recipe) => {
	const roles = getRecipeMealRoles(recipe);
	if (roles.length === 0) return DEFAULT_MEAL_ROLE_WEIGHT;
	return Math.max(...roles.map((r) => r.weight));
};

const computeNutrition = (recipeRow, recipeIngredientRows, ingredientsById) => {
	let kcal = 0, proteins = 0, carbs = 0, fats = 0, rawGrams = 0;

	for (const link of recipeIngredientRows ?? []) {
		const ing = ingredientsById.get(link.ingredient_id);
		if (!ing) continue;
		const qty = Number(link.quantity_grams) || 0;
		const factor = qty / 100;
		kcal     += Number(ing.calories_100g) * factor;
		proteins += Number(ing.proteins_100g) * factor;
		carbs    += Number(ing.carbs_100g)    * factor;
		fats     += Number(ing.fats_100g)     * factor;
		rawGrams += qty;
	}

	const yieldFactor = Number(recipeRow.yield_factor) || 1;
	const cookedGrams = rawGrams * yieldFactor;
	if (cookedGrams <= 0) {
		return {
			calories_100g: 0, proteins_100g: 0, carbs_100g: 0, fats_100g: 0,
			cooked_weight_grams: 0,
		};
	}

	const scale = 100 / cookedGrams;
	return {
		calories_100g: kcal * scale,
		proteins_100g: proteins * scale,
		carbs_100g: carbs * scale,
		fats_100g: fats * scale,
		cooked_weight_grams: cookedGrams,
	};
};

export const buildRecipe = (
	recipeRow,
	recipeIngredientRows,
	ingredientsById,
	recipeMealRoleRows,
	mealRolesById,
) => {
	const nutrition = computeNutrition(
		recipeRow,
		recipeIngredientRows,
		ingredientsById,
	);

	const meal_roles = (recipeMealRoleRows ?? [])
		.map((link) => {
			const role = mealRolesById?.get(link.meal_role_id);
			if (!role) return null;
			const override = link.weight_override;
			const weight =
				override != null
					? Number(override)
					: Number(role.default_weight);
			return { code_key: role.code_key, weight };
		})
		.filter(Boolean);

	return {
		id: recipeRow.id,
		name_key: recipeRow.name_key,
		yield_factor: Number(recipeRow.yield_factor),
		...nutrition,
		meal_roles,
	};
};

const getLateness = (mealIndex, mealCount) =>
	mealCount <= 1 ? 0 : mealIndex / (mealCount - 1);

const timeFitScore = (recipe, lateness) => {
	const carbs = getCarbs(recipe);
	const kcalPer100 = getCalories(recipe);
	return -(
		carbs * lateness * CARBS_LATENESS_WEIGHT +
		kcalPer100 * lateness * KCAL_LATENESS_WEIGHT
	);
};

const portionFitScore = (recipe, targetKcal) => {
	const kcalPer100 = getCalories(recipe);
	if (kcalPer100 <= 0) return -10;
	const gramsForTarget = (targetKcal / kcalPer100) * 100;
	const ratio = Math.max(gramsForTarget, 1) / IDEAL_PORTION_GRAMS;
	return -Math.abs(Math.log(ratio)) * 2;
};

export const scalePortion = (recipe, targetKcal) => {
	const kcalPer100 = getCalories(recipe);
	if (!kcalPer100 || kcalPer100 <= 0)
		return { grams: 100, kcal: 0, clamped: false };
	const rawGrams = (targetKcal / kcalPer100) * 100;
	const roundedGrams = Math.round(rawGrams / 10) * 10;
	const grams = Math.max(
		MIN_PORTION_GRAMS,
		Math.min(MAX_PORTION_GRAMS, roundedGrams),
	);
	const kcal = (grams / 100) * kcalPer100;
	return { grams, kcal, clamped: grams !== roundedGrams };
};

const buildSlots = (setup) => {
	const { selectedDays, meals } = setup;
	const mealCount = meals.length;
	const slots = [];
	for (const day of selectedDays) {
		meals.forEach((meal, mealIndex) => {
			const ratio = Number(meal.ratio) || 0;
			slots.push({
				day,
				mealIndex,
				mealId: meal.id,
				mealType: meal.type,
				targetKcal: setup.dailyKcal * (ratio / 100),
				lateness: getLateness(mealIndex, mealCount),
				recipes: [],
			});
		});
	}
	return slots;
};

const isRecipeUsedOnSameDay = (slots, slot, recipeId) =>
	slots
		.filter((s) => s.day === slot.day)
		.some((s) => s.recipes.some((r) => r.id === recipeId));

const assignEachRecipeOnce = (pairs, slots, recipesById, selectedRecipes) => {
	const usedRecipeIds = new Set();
	for (const { si, recipeId } of pairs) {
		if (usedRecipeIds.size === selectedRecipes.length) break;
		if (usedRecipeIds.has(recipeId)) continue;
		if (slots[si].recipes.length > 0) continue;
		slots[si].recipes.push(recipesById.get(recipeId));
		usedRecipeIds.add(recipeId);
	}
	return usedRecipeIds;
};

const fillEmptySlots = (slots, selectedRecipes) => {
	const usageCount = new Map();
	for (const slot of slots)
		for (const r of slot.recipes)
			usageCount.set(r.id, (usageCount.get(r.id) ?? 0) + 1);

	for (const slot of slots) {
		if (slot.recipes.length > 0) continue;
		let bestRecipe = null;
		let bestScore = -Infinity;
		for (const recipe of selectedRecipes) {
			const sameDay = isRecipeUsedOnSameDay(slots, slot, recipe.id);
			const totalUses = usageCount.get(recipe.id) ?? 0;
			const score =
				timeFitScore(recipe, slot.lateness) +
				portionFitScore(recipe, slot.targetKcal) -
				(sameDay ? SAME_DAY_REPEAT_PENALTY : 0) -
				totalUses * USAGE_COUNT_PENALTY;
			if (score > bestScore) {
				bestScore = score;
				bestRecipe = recipe;
			}
		}

		if (bestRecipe) {
			slot.recipes.push(bestRecipe);
			usageCount.set(bestRecipe.id, (usageCount.get(bestRecipe.id) ?? 0) + 1);
		}
	}
};

const assignLeftoverRecipes = (slots, selectedRecipes, usedRecipeIds) => {
	const leftovers = selectedRecipes.filter((r) => !usedRecipeIds.has(r.id));
	for (const recipe of leftovers) {
		let bestSlot = null;
		let bestScore = -Infinity;
		for (const slot of slots) {
			const targetPerRecipe = slot.targetKcal / (slot.recipes.length + 1);
			const score =
				timeFitScore(recipe, slot.lateness) +
				portionFitScore(recipe, targetPerRecipe);
			if (score > bestScore) {
				bestScore = score;
				bestSlot = slot;
			}
		}

		if (bestSlot) {
			bestSlot.recipes.push(recipe);
			usedRecipeIds.add(recipe.id);
		}
	}
};

const buildUsageCount = (slots) => {
	const usageCount = new Map();
	for (const slot of slots)
		for (const r of slot.recipes)
			usageCount.set(r.id, (usageCount.get(r.id) ?? 0) + 1);
	return usageCount;
};

const balanceByMealRole = (slots, selectedRecipes, mealRoles) => {
	const usageCount = buildUsageCount(slots);

	for (const slot of slots) {
		for (let iter = 0; iter < mealRoles.size; iter++) {
			const present = new Set();
			for (const r of slot.recipes)
				for (const role of getRecipeMealRoles(r)) present.add(role.code_key);

			const missing = [...mealRoles].filter((c) => !present.has(c));
			if (missing.length === 0) break;

			let bestRecipe = null;
			let bestScore = -Infinity;

			for (const recipe of selectedRecipes) {
				if (slot.recipes.some((r) => r.id === recipe.id)) continue;
				const roles = getRecipeMealRoles(recipe).map((r) => r.code_key);
				if (!roles.some((c) => missing.includes(c))) continue;

				const sameDay = isRecipeUsedOnSameDay(slots, slot, recipe.id);
				const totalUses = usageCount.get(recipe.id) ?? 0;

				const score =
					timeFitScore(recipe, slot.lateness) +
					portionFitScore(
						recipe,
						slot.targetKcal / (slot.recipes.length + 1),
					) -
					(sameDay ? SAME_DAY_REPEAT_PENALTY : 0) -
					totalUses * USAGE_COUNT_PENALTY;
				if (score > bestScore) {
					bestScore = score;
					bestRecipe = recipe;
				}
			}
			if (!bestRecipe) break;

			slot.recipes.push(bestRecipe);
			usageCount.set(bestRecipe.id, (usageCount.get(bestRecipe.id) ?? 0) + 1);
		}
	}
};

const balanceByDiversity = (slots, selectedRecipes) => {
	const getDominantMacro = (recipe) => {
		const carbs = getCarbs(recipe);
		const proteins = getProteins(recipe);
		const fats = getFats(recipe);
		const max = Math.max(carbs, proteins, fats);
		if (max <= 0) return null;
		if (carbs === max) return "carbs";
		if (proteins === max) return "proteins";
		return "fats";
	};
	const usageCount = buildUsageCount(slots);

	for (const slot of slots) {
		while (slot.recipes.length < MIN_RECIPES_PER_MEAL_FALLBACK) {
			let bestRecipe = null;
			let bestScore = -Infinity;
			for (const recipe of selectedRecipes) {
				if (slot.recipes.some((r) => r.id === recipe.id)) continue;
				const macro = getDominantMacro(recipe);
				const hasSame = slot.recipes.some((r) => getDominantMacro(r) === macro);
				const bonus = macro && !hasSame ? DIVERSITY_BONUS : 0;
				const sameDay = isRecipeUsedOnSameDay(slots, slot, recipe.id);
				const totalUses = usageCount.get(recipe.id) ?? 0;
				const score =
					timeFitScore(recipe, slot.lateness) +
					portionFitScore(recipe, slot.targetKcal / (slot.recipes.length + 1)) +
					bonus -
					(sameDay ? SAME_DAY_REPEAT_PENALTY : 0) -
					totalUses * USAGE_COUNT_PENALTY;
				if (score > bestScore) {
					bestScore = score;
					bestRecipe = recipe;
				}
			}
			if (!bestRecipe) break;
			slot.recipes.push(bestRecipe);
			usageCount.set(bestRecipe.id, (usageCount.get(bestRecipe.id) ?? 0) + 1);
		}
	}
};

const balanceMeals = (slots, selectedRecipes) => {
	const roles = collectMealRoles(selectedRecipes);
	if (roles.size > 0) balanceByMealRole(slots, selectedRecipes, roles);
	else balanceByDiversity(slots, selectedRecipes);
};

const computeRecipeTargets = (slot) => {
	const targets = new Map();
	if (slot.recipes.length === 0) return targets;

	const weights = slot.recipes.map((recipe) => ({
		recipe,
		weight: getEffectiveWeight(recipe),
	}));
	const totalWeight = weights.reduce((s, w) => s + w.weight, 0);

	if (totalWeight <= 0) {
		const per = slot.targetKcal / slot.recipes.length;
		for (const r of slot.recipes) targets.set(r.id, per);
		return targets;
	}

	for (const { recipe, weight } of weights)
		targets.set(recipe.id, slot.targetKcal * (weight / totalWeight));
	return targets;
};

const materializeSlot = (slot) => {
	const targets = computeRecipeTargets(slot);
	const fallbackTarget = slot.recipes.length > 0 ? slot.targetKcal / slot.recipes.length : 0;

	const recipes = slot.recipes.map((recipe) => {
		const targetKcal = targets.get(recipe.id) ?? fallbackTarget;
		const { grams, kcal, clamped } = scalePortion(recipe, targetKcal);
		return {
			id: recipe.id,
			name_key: recipe.name_key,
			grams,
			kcal,
			targetKcal,
			clamped,
			macros: computeRecipeMacros(recipe, grams),
		};
	});

	const actualKcal = recipes.reduce((sum, r) => sum + r.kcal, 0);

	return {
		mealIndex: slot.mealIndex,
		mealId: slot.mealId,
		mealType: slot.mealType,
		targetKcal: slot.targetKcal,
		actualKcal,
		recipes,
	};
};

export const generateDietPlan = (selectedRecipes, setup) => {
	if (!Array.isArray(selectedRecipes) || selectedRecipes.length === 0)
		return [];
	if (!setup?.selectedDays?.length) return [];
	if (!setup?.meals?.length) return [];
	if (!setup.dailyKcal || setup.dailyKcal <= 0) return [];

	const recipesById = new Map(selectedRecipes.map((r) => [r.id, r]));
	const slots = buildSlots(setup);

	const pairs = [];
	for (let si = 0; si < slots.length; si++) {
		const slot = slots[si];
		for (const recipe of selectedRecipes) {
			pairs.push({
				si,
				recipeId: recipe.id,
				score:
					timeFitScore(recipe, slot.lateness) +
					portionFitScore(recipe, slot.targetKcal),
			});
		}
	}
	pairs.sort((a, b) => b.score - a.score);

	const usedRecipeIds = assignEachRecipeOnce(
		pairs,
		slots,
		recipesById,
		selectedRecipes,
	);

	fillEmptySlots(slots, selectedRecipes);
	assignLeftoverRecipes(slots, selectedRecipes, usedRecipeIds);
	balanceMeals(slots, selectedRecipes);

	const plan = [];
	for (const day of setup.selectedDays) {
		const daySlots = slots.filter((s) => s.day === day);
		const meals = daySlots.map(materializeSlot);
		const totalKcal = meals.reduce((sum, m) => sum + m.actualKcal, 0);
		plan.push({
			day,
			meals,
			totalKcal,
			targetKcal: setup.dailyKcal,
		});
	}

	return plan;
};

export const summarizePlanMacros = (plan) => {
	let carbs = 0, proteins = 0, fats = 0, kcal = 0;
	for (const day of plan) {
		for (const meal of day.meals) {
			for (const recipe of meal.recipes) {
				carbs += recipe.macros.carbs;
				proteins += recipe.macros.proteins;
				fats += recipe.macros.fats;
				kcal += recipe.kcal;
			}
		}
	}

	return { carbs, proteins, fats, kcal };
};

export const countRecipeUsage = (plan) => {
	const counts = new Map();
	for (const day of plan)
		for (const meal of day.meals)
			for (const recipe of meal.recipes)
				counts.set(recipe.id, (counts.get(recipe.id) ?? 0) + 1);
	return counts;
};
