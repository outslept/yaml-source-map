# yaml-source-map

Parse YAML and map every node path to its source location: line, column and character offsets. Built for schema validation errors and CLI diagnostics.

## Usage

```ts
import { YamlSourceMap } from "yaml-source-map";

const source = `database:
  host: localhost
  port: 5432
  credentials:
    username: admin`;

const { data, sourceMap } = YamlSourceMap.parseWithSourceMap(source);

// A dot-separated string or a path array, e.g. `issue.path` from a Zod error.
const location = sourceMap.lookup(["database", "port"]);
// {
//   line: 3, column: 9, position: 36,
//   endLine: 3, endColumn: 13, endPosition: 40,
// }
```

## Error reporting

```ts
const location = sourceMap.lookup("database.port");

if (location !== undefined) {
  const width = location.endLine === location.line ? location.endColumn - location.column : 1;
  console.log(`${location.line} | ${sourceMap.getLineText(location.line)}`);
  console.log(`  | ${" ".repeat(location.column - 1)}${"^".repeat(width)}`);
}
// 3 |   port: 5432
//   |         ^^^^
```

To point at the key instead of the value, use `lookupKey`:

```ts
sourceMap.lookupKey("database.port"); // location of `port`
```

To raise your own error with a position in its message:

```ts
throw sourceMap.createError("port must be below 1024", ["database", "port"]);
// YamlSourceMapError: port must be below 1024 (line 3, column 9)
```

## Paths

A path is a string or an array of segments.

- A string is split on `.`. The empty string is the root.
- An array is used as is. Use it for keys that contain dots: `["a.b"]` is the key `a.b`, while `"a.b"` is the key `b` inside `a`.
- Numbers and numeric strings address sequence items the same way: `["items", 1]` equals `"items.1"`.
- The root document is `[]` or `""`.

## API

### `YamlSourceMap.parseWithSourceMap<T>(source, options?)`

Parses a YAML string and indexes every node. Returns `{ document, sourceMap, data }`, where `document` is the parsed `yaml` document and `data` is `document.toJS()` typed as `T`. Nothing validates `T`.

Throws the first parse error reported by `yaml`, including duplicate keys and sources with several documents. The source map is immutable once created.

Options are the `yaml` parse, document and schema options, except `lineCounter`, plus:

| Option         | Default | Description                                                                                       |
| -------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `throwOnError` | `true`  | When `false`, errors stay in `document.errors` and `data` may be partial instead of being thrown. |

### `sourceMap.lookup(path): SourceLocation | undefined`

Location of the value at `path`.

```ts
interface SourceLocation {
  line: number; // 1-based
  column: number; // 1-based
  position: number; // 0-based offset of the first character
  endLine: number; // 1-based
  endColumn: number; // 1-based
  endPosition: number; // 0-based offset right after the last character
}
```

Columns and offsets count UTF-16 code units, like string indexes in JavaScript.

### `sourceMap.lookupKey(path): SourceLocation | undefined`

Location of the key that holds the value at `path`. Returns `undefined` for the root and for sequence items.

### `sourceMap.getPaths(): readonly (readonly string[])[]`

Every indexed path as an array of segments, in document order (parents before children). Sequence indexes are strings, for example `["items", "0", "name"]`.

### `sourceMap.getSourceText(location, length?): string`

Source text of a location (`position` to `endPosition`), or `length` characters starting at `location.position`.

### `sourceMap.getLineText(lineNumber): string`

Text of a 1-based line without its line break. Returns `""` for a line that does not exist. Both `\n` and `\r\n` are handled.

### `sourceMap.createError(message, path?): YamlSourceMapError`

Creates an error for the value at `path`. It has `path` (the segments, or `undefined` when no path was given) and `location` (`undefined` when the path does not exist). When a location is found, the message gets a `(line N, column M)` suffix.

## Limitations

- An alias (`*ref`) is recorded where it is written. Its target is not traversed again, so paths inside an aliased node resolve only at the anchor.
- Map entries whose key is not a plain scalar, such as `? [a, b]`, or whose key is `null`, are not indexed.
- Locations are not validated against the data. A path that exists in `data` but not in the source, for example one produced by a merge key, has no location.

## Development

```sh
pnpm install
pnpm test
```

## License

MIT
