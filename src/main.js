import { createApp } from "vue";
import App from "./App.js";
import { i18next, i18nextVue, initI18n, t } from "./i18n.js";
import router from "./router.js";
import { createMeasurementSystemResolver } from "./utils/measurement.js";

(async () => {
	const { manifest } = await initI18n();
	const getMeasurementSystem = createMeasurementSystemResolver(manifest);

	const app = createApp(App);
	app.use(router);
	app.use(i18nextVue, { i18next });
	app.config.globalProperties.$t = t;
	app.provide("getMeasurementSystem", getMeasurementSystem);
	app.mount("#app");
})();
