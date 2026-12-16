import { format } from 'node:util';

function message(args) {
  const text = format(...args);
  const token = process.env.TELEGRAM_BOT_API_KEY;
  return token ? text.replaceAll(token, '[REDACTED]').replaceAll(encodeURIComponent(token), '[REDACTED]') : text;
}

const logger = {
  info: (...args) => {
    console.log(new Date().toISOString(), '[INFO]', message(args));
  },
  warn: (...args) => {
    console.warn(new Date().toISOString(), '[WARN]', message(args));
  },
  error: (...args) => {
    console.error(new Date().toISOString(), '[ERROR]', message(args));
  },
  debug: (...args) => {
    if (process.env.DEBUG) {
      console.debug(new Date().toISOString(), '[DEBUG]', message(args));
    }
  },
};

export default logger;

