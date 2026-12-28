/** Writes the pre-built screens into the database. `npm run db:setup` ends with this, and it can be repeated at any time. */
import { openDatabase } from '../db/client.ts';
import { seedScreens } from '../screen/prebuilt.ts';
import { fieldsWithoutData } from '../screen/saved.ts';
import { loadVocabulary } from '../screen/vocabulary.ts';
import { run } from './run.ts';

await run(async () => {
  const db = await openDatabase();
  try {
    const screens = await seedScreens(db);
    const vocabulary = await loadVocabulary(db);
    const waiting = screens.filter((screen) => fieldsWithoutData(screen, vocabulary).length > 0);
    console.log(`${screens.length} pre-built screens are in the database.${waiting.length > 0 ? ` ${waiting.length} of them wait for fundamentals: ${waiting.map(({ name }) => name).join(', ')}.` : ''}`);
  } finally {
    await db.$disconnect();
  }
});
