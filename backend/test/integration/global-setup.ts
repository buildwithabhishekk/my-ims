import { prepareTestDatabase } from '../helpers/db-setup.js';

export default async function globalSetup(): Promise<void> {
  await prepareTestDatabase();
}
