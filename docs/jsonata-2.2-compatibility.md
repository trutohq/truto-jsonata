# JSONata 2.0.6 → 2.2 compatibility

`truto-jsonata` 2.x used JSONata 2.0.6. 3.x uses JSONata 2.2 and gives the
2.0 result for every expression, except where a row below says "Kept". Every
build bundles jsonata with small exact-match patches
(`scripts/jsonata20Patches.ts`); the build fails if a patch no longer applies.

| Upstream change                                     | Treatment                                                                                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Number text keeps every digit of a whole number     | Patched back to 2.0: 15 significant digits (`&`, `$string`, the transform operator).                        |
| A function value is false in a condition            | Patched back to 2.0: a function value is true, as any non-empty object.                                     |
| Date picture widths, `[f]` and digit-width parsing  | Patched back to 2.0 (`$fromMillis` and `$toMillis` with a picture).                                         |
| ISO 8601 check in `$toMillis`                       | Kept 2.2's check, which runs in linear time. Truto's `$toMillis` accepts the same text as 2.0 did.          |
| `$pad` truncates a fractional width                 | Patched back to 2.0: a fractional width throws as before.                                                   |
| `$contains` with an undefined token                 | Patched back to 2.0: it throws as before.                                                                   |
| `$formatNumber` prefix/suffix errors                | Patched back to 2.0 error text.                                                                             |
| `$formatNumber` exponent picture on 0 or a negative | Kept: 2.0 never returned; 2.2 gives the number.                                                             |
| `[n]` awaits a promise held in an array             | Patched back to 2.0.                                                                                        |
| Grouping (`{…}`, `#`, `@`) of an empty input        | Patched back to 2.0: it throws as before.                                                                   |
| New `??` and `?:` operators                         | Patched back to 2.0: a parse error (S0211).                                                                 |
| Variadic lambda signatures (`<n+>`)                 | Patched back to 2.0 argument binding.                                                                       |
| Range size error text (D2014)                       | Patched back to the 2.0 text.                                                                               |
| A partially applied builtin sees the caller's scope | Patched back to 2.0.                                                                                        |
| Internal frame fields (`base`, `depth`, …)          | Patched back: hidden from enumeration, so a lambda in a result serializes as in 2.0.                        |
| Each evaluate gets its own root frame               | Kept: `$$` in concurrent evaluates and a top-level `$x :=` no longer leak between evaluates.                |
| Property lookup reads own properties only           | Kept (security). Truto's native values are readable through the host boundary below.                        |
| Null-prototype objects and own-key iteration        | Kept inside JSONata (security). Results, Truto functions and the caller's functions get `Object.prototype`. |
| `*` and `**` skip function internals                | Kept (security).                                                                                            |
| `_jsonata_*` object keys are reserved               | Kept (security).                                                                                            |
| `$append` and range guardrails                      | Kept; no effect on ordinary input.                                                                          |
| `$dependencyGraph`                                  | New in 3.x; 2.x had no such function.                                                                       |

## Truto host boundary

The default entrypoint makes values cross an expression as they did in
JSONata 2.0:

- **Natives in the input** read as before: every member their class defines,
  `toString`, `valueOf` and `toLocaleString` included, and only their own
  keys are listed. A method runs on the value it is read from, or on `null`
  when it is passed on as a value (`$map(a, $.x.f)`), and keeps its
  parameter count. `Blob`, `File` and `ArrayBuffer` get their members
  stamped as hidden own properties. A `Date` or a typed array is read
  through a stamped copy (a typed array copy shares the same bytes); the
  caller's own value is not changed and comes back itself. `ReadableStream`,
  host Luxon `DateTime` values and every other class instance (`URL`,
  `Response`, `Headers`, `Map`, `Error`, …) use readable wrappers.
- **Results** come back with real natives in place of wrappers, ordinary
  objects in place of JSONata's null-prototype objects, and jsonata's array
  flags (`sequence`) as before. A null-prototype object the caller made comes
  back as it was.
- **Functions** (Truto's own, and a caller's own given as a binding, through
  `assign` or through `registerFunction`) get `Object.prototype` objects and
  real natives. A caller's function gets JSONata's objects themselves, so one
  that returns or changes its argument (a `clone` binding that the transform
  operator writes into) works on the same object.

Traversal is cycle-safe. Frozen or sealed values use a wrapper or a copy.

## Known differences

- `$dependencyGraph` is new.
- The kept rows above.
- `$jsToXml` of a lambda prints the engine's own function source, which is
  not the 2.0 source.
- In Node only, one key of a stream made by `tee()` is not listed, where 2.0
  listed it.
- A `Blob`, `File` or `ArrayBuffer` in the input gets its members as hidden
  own properties. `Object.keys` and JSON do not show them;
  `Object.getOwnPropertyNames` does.
- 2.0 kept a builtin's name for later errors across all expressions in a
  process (`$map(a, $toMillis)` named `toMillis` only after an earlier direct
  call). 3.x does not share that state between expressions.

## Regression gate

- `src/__tests__/legacy201Compatibility.test.ts` runs the same cases on the
  published `@truto/truto-jsonata@2.0.1` package and on this one.
- `src/__tests__/jsonata20EngineParity.test.ts` holds one 2.0 result per
  patched engine change.
- `src/__tests__/jsonata20CallerParity.test.ts` covers the caller's
  functions and native values.
