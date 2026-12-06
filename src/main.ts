import { APP_VERSION } from './version';

const app = document.getElementById('app');
if (app) app.innerHTML = `<h1>Frame Designer v${APP_VERSION}</h1>`;
