// Builds the page's script (web/app.js) and its demo set (web/fixtures.json). web/ is then a static site:
// deploy it anywhere as a read-only demo that runs checks in the browser on fixture data.
import { buildWeb } from '../src/web/bundle.js';

await buildWeb('web');
console.log('built web/app.js and web/fixtures.json');
