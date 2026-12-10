const fs = require("fs");
let c = fs.readFileSync("src/lib/timetable.ts", "utf8");
// Remove the duplicate JSDoc block (there are two identical ones)
const old = `/**
 * Updates a matched instance by index.
 * @param result - The array of instances.
 * @param matchingIndex - The index of the instance to update.
 * @param updater - Function to produce the updated instance.
 */
/**
 * Updates a matched instance by index.
 * @param result - The array of instances.
 * @param matchingIndex - The index of the instance to update.
 * @param updater - Function to produce the updated instance.
 */`;
const n1 = `/**
 * Updates a matched instance by index.
 * @param result - The array of instances.
 * @param matchingIndex - The index of the instance to update.
 * @param updater - Function to produce the updated instance.
 */`;
if (c.includes(old)) { c = c.replace(old, n1); console.log("OK removed duplicate"); } else { console.log("FAIL pattern"); }
fs.writeFileSync("src/lib/timetable.ts", c);
console.log("Done");
