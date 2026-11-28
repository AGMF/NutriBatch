const DEFAULT_PACKAGE = { package_amount: 1, package_unit: "kilogram" };

const toBaseUnit = (qty, from, to, conversions) => {
	if (from === to) return qty;
	const direct = conversions.get(`${from}:${to}`);
	if (direct != null) return qty * direct;
	const inverse = conversions.get(`${to}:${from}`);
	if (inverse != null && inverse > 0) return qty / inverse;
	if (inverse != null && inverse > 0) return qty / inverse;
};

const resolveScale = (recipe, portions) => {
	const portion = portions[recipe.id];
	if (portion == null || portion <= 0) return 0;
	const cookedWeight = Number(
		recipe.cooked_weight_grams ?? recipe.total_yield_grams,
	);
	if (!(cookedWeight > 0)) return 0;
	return portion / cookedWeight;
};

const aggregate = (recipes, portions) => {
	const map = new Map();

	for (const recipe of recipes) {
		const scale = resolveScale(recipe, portions);
		if (scale <= 0) continue;

		for (const ri of recipe.recipe_ingredients ?? []) {
			const ing = ri.ingredients;
			if (!ing?.code_key) continue;
			if (ing.is_purchasable === false) continue;

			const qty = (Number(ri.quantity_grams) || 0) * scale;
			if (qty <= 0) continue;

			const key = ing.code_key;
			if (!map.has(key)) {
				map.set(key, {
					codeKey: key,
					nameKey: key,
					unit: ing.unit ?? "gram",
					totalQuantity: 0,
					packages: ing.packages ?? [],
				});
			}
			map.get(key).totalQuantity += qty;
		}
	}

	return [...map.values()];
};

const pickPackage = (item, defaults) => {
	const fromIngredient =
		item.packages.find((p) => p.is_default) ?? item.packages[0];
	if (fromIngredient) {
		return {
			package_amount: Number(fromIngredient.package_amount),
			package_unit: fromIngredient.package_unit,
		};
	}
	return defaults.get(item.unit) ?? DEFAULT_PACKAGE;
};

const roundToPurchase = (item, defaults, conversions) => {
	const pkg = pickPackage(item, defaults);
	const qtyInPkgUnit = toBaseUnit(
		item.totalQuantity,
		item.unit,
		pkg.package_unit,
		conversions,
	);
	const multiple = Math.max(1, Math.ceil(qtyInPkgUnit / pkg.package_amount));

	return {
		...item,
		purchaseQuantity: multiple * pkg.package_amount,
		purchaseUnit: pkg.package_unit,
	};
};

export const buildShoppingList = (recipes, portions, rules) => {
	if (!Array.isArray(recipes) || recipes.length === 0) return [];
	const { defaultPackages, conversions } = rules;
	const scoped = recipes.filter((r) => portions[r.id] != null);

	return aggregate(scoped, portions)
		.map((item) => roundToPurchase(item, defaultPackages, conversions))
		.sort((a, b) => a.nameKey.localeCompare(b.nameKey));
};
