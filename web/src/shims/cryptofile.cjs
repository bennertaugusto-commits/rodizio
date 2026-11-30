// Browser replacement for telegram/CryptoFile.js (which re-exports Node's crypto as default)
const c = require("../../node_modules/telegram/crypto/crypto.js");
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = c;
