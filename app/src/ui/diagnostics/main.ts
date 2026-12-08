import { Translator, pageLanguage } from '../i18n/i18n.ts';
import { DiagnosticsPage } from './diagnostics-page.ts';

const i18n = new Translator(pageLanguage());
document.documentElement.lang = i18n.language;
document.title = i18n.t('diagnostics.title');
customElements.define('diagnostics-page', DiagnosticsPage);
const page = new DiagnosticsPage();
page.i18n = i18n;
page.bridge = window.bridge;
document.body.append(page);
