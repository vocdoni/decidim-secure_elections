// jsdom does not expose `TextEncoder`/`TextDecoder` as globals, though every browser the
// booth targets has them. Lend it Node's.
const { TextDecoder, TextEncoder } = require("node:util");

global.TextEncoder ||= TextEncoder;
global.TextDecoder ||= TextDecoder;
