// Generates src/types/visualSchema.ts from the backend's Pydantic JSON Schema (src/types/schemas.json).
// Regenerate after changing backend/app/schemas.py:
//   backend/.venv/bin/python backend/scripts/export_schemas.py && npm run gen:types
import { readFileSync, writeFileSync } from "node:fs";
import { compile } from "json-schema-to-typescript";

const schema = JSON.parse(readFileSync(new URL("../src/types/schemas.json", import.meta.url), "utf-8"));
// Expose every definition as a named export.
const root = { title: "TutorContracts", type: "object", additionalProperties: false, $defs: schema.$defs,
  properties: Object.fromEntries(Object.keys(schema.$defs).map((k) => [k, { $ref: `#/$defs/${k}` }])) };
const ts = await compile(root, "TutorContracts", {
  bannerComment: "/* Generated from backend/app/schemas.py by scripts/gen-types.mjs. Do not edit by hand. */",
  additionalProperties: false, unreachableDefinitions: true, strictIndexSignatures: true, maxItems: -1, // length limits are enforced server-side; tuples here are unusable
});
writeFileSync(new URL("../src/types/visualSchema.ts", import.meta.url), ts);
console.log("wrote src/types/visualSchema.ts");
