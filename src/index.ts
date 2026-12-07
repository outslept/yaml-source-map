import {
  LineCounter,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  type Document,
  type DocumentOptions,
  type Node,
  type ParseOptions as YamlParseOptions,
  type SchemaOptions,
} from "yaml";

/** Position of a node in the source text. Columns count UTF-16 code units. */
export interface SourceLocation {
  /** 1-based line of the first character. */
  readonly line: number;
  /** 1-based column of the first character. */
  readonly column: number;
  /** 0-based offset of the first character. */
  readonly position: number;
  /** 1-based line of the end position. */
  readonly endLine: number;
  /** 1-based column of the end position. */
  readonly endColumn: number;
  /** 0-based offset right after the last character of the value. */
  readonly endPosition: number;
}

/**
 * Path to a node. A string is split on `.`; use an array for keys that
 * contain dots. Numbers address sequence items. The root is `""` or `[]`.
 */
export type PathInput = string | readonly (string | number)[];

export interface ParseOptions
  extends Omit<YamlParseOptions, "lineCounter">, DocumentOptions, SchemaOptions {
  /**
   * Throw the first parse error, like `yaml.parse` does. When `false`, errors
   * stay in `document.errors` and `data` may be partial. Default: `true`.
   */
  readonly throwOnError?: boolean | undefined;
}

export interface ParseResult<T> {
  readonly document: Document.Parsed;
  readonly sourceMap: YamlSourceMap;
  readonly data: T;
}

/** Error raised for a problem found at a known place of the document. */
export class YamlSourceMapError extends Error {
  override readonly name = "YamlSourceMapError";
  readonly path: readonly string[] | undefined;
  /** Location of the value at `path`, or `undefined` when the path does not exist. */
  readonly location: SourceLocation | undefined;

  constructor(
    message: string,
    path: readonly string[] | undefined,
    location: SourceLocation | undefined,
  ) {
    super(
      location === undefined
        ? message
        : `${message} (line ${location.line}, column ${location.column})`,
    );
    this.path = path;
    this.location = location;
  }
}

interface Entry {
  readonly segments: readonly string[];
  readonly value: SourceLocation;
  /** Set for map values only. */
  readonly key: SourceLocation | undefined;
}

function toSegments(path: PathInput): readonly string[] {
  if (typeof path === "string") return path === "" ? [] : path.split(".");
  return path.map((segment) => String(segment));
}

function toKey(segments: readonly string[]): string {
  return JSON.stringify(segments);
}

function toLocation(lineCounter: LineCounter, range: readonly [number, number, number]) {
  const start = lineCounter.linePos(range[0]);
  const end = lineCounter.linePos(range[1]);
  return {
    line: start.line,
    column: start.col,
    position: range[0],
    endLine: end.line,
    endColumn: end.col,
    endPosition: range[1],
  } satisfies SourceLocation;
}

function collect(
  node: Node,
  segments: readonly string[],
  key: SourceLocation | undefined,
  lineCounter: LineCounter,
  entries: Map<string, Entry>,
): void {
  if (!node.range) return;
  entries.set(toKey(segments), {
    segments,
    value: toLocation(lineCounter, node.range),
    key,
  });

  if (isMap(node)) {
    for (const pair of node.items) {
      // Complex and null keys have no string path and are skipped.
      if (!isScalar(pair.key) || pair.key.value == null || !isNode(pair.value)) continue;
      const keyLocation = pair.key.range ? toLocation(lineCounter, pair.key.range) : undefined;
      collect(pair.value, [...segments, String(pair.key.value)], keyLocation, lineCounter, entries);
    }
  } else if (isSeq(node)) {
    node.items.forEach((item, index) => {
      if (isNode(item))
        collect(item, [...segments, String(index)], undefined, lineCounter, entries);
    });
  }
}

/**
 * Immutable index from document paths to source locations.
 * Create it with {@link YamlSourceMap.parseWithSourceMap}.
 *
 * Aliases (`*ref`) are recorded at the alias itself; their target is not traversed again.
 */
export class YamlSourceMap {
  readonly #source: string;
  readonly #lineStarts: readonly number[];
  readonly #entries: ReadonlyMap<string, Entry>;
  readonly #paths: readonly (readonly string[])[];

  private constructor(source: string, lineCounter: LineCounter, document: Document.Parsed) {
    const entries = new Map<string, Entry>();
    if (document.contents) collect(document.contents, [], undefined, lineCounter, entries);
    this.#source = source;
    this.#lineStarts = [...lineCounter.lineStarts];
    this.#entries = entries;
    this.#paths = [...entries.values()].map((entry) => entry.segments);
  }

  /**
   * Parses `source` and indexes every node.
   * @throws The first YAML parse error unless `throwOnError` is `false`.
   */
  static parseWithSourceMap<T = unknown>(
    source: string,
    options: ParseOptions = {},
  ): ParseResult<T> {
    const { throwOnError = true, ...yamlOptions } = options;
    const lineCounter = new LineCounter();
    const document = parseDocument(source, { ...yamlOptions, lineCounter });
    const [firstError] = document.errors;
    if (throwOnError && firstError !== undefined) throw firstError;
    return {
      document,
      sourceMap: new YamlSourceMap(source, lineCounter, document),
      // The caller chooses T; nothing validates it.
      data: document.toJS() as T,
    };
  }

  /** Location of the value at `path`. */
  lookup(path: PathInput): SourceLocation | undefined {
    return this.#entries.get(toKey(toSegments(path)))?.value;
  }

  /** Location of the key that holds the value at `path`. Undefined for the root and sequence items. */
  lookupKey(path: PathInput): SourceLocation | undefined {
    return this.#entries.get(toKey(toSegments(path)))?.key;
  }

  /** All indexed paths in document order. */
  getPaths(): readonly (readonly string[])[] {
    return this.#paths;
  }

  /** Source text of a location, or `length` characters from its start. */
  getSourceText(location: SourceLocation, length?: number): string {
    const end =
      length === undefined ? location.endPosition : location.position + Math.max(0, length);
    return this.#source.slice(location.position, end);
  }

  /** Text of a 1-based line without its line break, or `""` when out of range. */
  getLineText(lineNumber: number): string {
    const index = lineNumber - 1;
    const start = this.#lineStarts[index];
    if (start === undefined) return "";
    const next = this.#lineStarts[index + 1] ?? this.#source.length;
    return this.#source.slice(start, next).replace(/\r?\n$/, "");
  }

  /** Creates an error that points at the value at `path`. */
  createError(message: string, path?: PathInput): YamlSourceMapError {
    if (path === undefined) return new YamlSourceMapError(message, undefined, undefined);
    const segments = toSegments(path);
    return new YamlSourceMapError(message, segments, this.#entries.get(toKey(segments))?.value);
  }
}
