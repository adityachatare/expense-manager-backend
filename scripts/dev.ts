import app from '../src/index.js';
import { createLogger } from '../src/logger.js';

const port = Number(process.env.PORT ?? 3000);
const logger = createLogger();

app.listen(port, (err?: Error) => {
  if (err) throw err;
  logger.info(`API is running on http://localhost:${port}`);
});
