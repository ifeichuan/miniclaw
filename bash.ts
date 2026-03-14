import { $ } from "bun";

let text = await $`ls ~/Document`.text();
console.log(text);
