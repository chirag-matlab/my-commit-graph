/** Connects host.js with the IDE. Everything goes over addresses that Pages.kt answers. */
import { run } from './host.js';

let calls = 0;
async function call(name, data = {}, signal) {
  const id = ++calls;
  tellIde(JSON.stringify({ id, name, data }));
  const answer = await fetch(`/answer/${id}`, { signal }); // stopping this also stops Git
  const { value, error } = await answer.json();
  if (error !== undefined) throw new Error(error);
  return value;
}
const read = async (file) => (await fetch(`/src/${file.slice(2)}.js`)).text();

const hear = await run(call, read).catch((error) => { call('failed', { text: String(error.stack ?? error) }); throw error; });
for (;;) {
  const events = await (await fetch('/next')).json(); // it answers when there is something
  for (const event of events) hear(event);
}
