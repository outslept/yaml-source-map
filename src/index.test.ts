import { describe, expect, it } from "vitest";
import { YamlSourceMap, YamlSourceMapError } from "./index.js";
import type { PathInput, SourceLocation } from "./index.js";

function locate(sourceMap: YamlSourceMap, path: PathInput): SourceLocation {
  const location = sourceMap.lookup(path);
  if (location === undefined) throw new Error(`no location for ${JSON.stringify(path)}`);
  return location;
}

describe("YamlSourceMap", () => {
  it("maps nested objects and supports string or array paths", () => {
    const yaml = `foo:\n  bar: "value"\n  baz: 42`;
    const { sourceMap, data } = YamlSourceMap.parseWithSourceMap(yaml);

    expect(data).toEqual({ foo: { bar: "value", baz: 42 } });
    expect(sourceMap.getPaths()).toStrictEqual([[], ["foo"], ["foo", "bar"], ["foo", "baz"]]);
    expect(sourceMap.lookup("foo.bar")).toStrictEqual({
      line: 2,
      column: 8,
      position: 12,
      endLine: 2,
      endColumn: 15,
      endPosition: 19,
    });
    expect(sourceMap.lookup(["foo", "baz"])).toStrictEqual({
      line: 3,
      column: 8,
      position: 27,
      endLine: 3,
      endColumn: 10,
      endPosition: 29,
    });
    expect(sourceMap.lookup("foo.missing")).toBeUndefined();
  });

  it("maps sequences and nested items", () => {
    const yaml = `items:\n  - name: alpha\n    value: 100\n  - name: beta\n    value: 200`;
    const { sourceMap, data } = YamlSourceMap.parseWithSourceMap(yaml);

    expect(data).toEqual({
      items: [
        { name: "alpha", value: 100 },
        { name: "beta", value: 200 },
      ],
    });
    expect(sourceMap.getPaths()).toStrictEqual([
      [],
      ["items"],
      ["items", "0"],
      ["items", "0", "name"],
      ["items", "0", "value"],
      ["items", "1"],
      ["items", "1", "name"],
      ["items", "1", "value"],
    ]);
    expect(sourceMap.lookup(["items", 1, "name"])).toStrictEqual({
      line: 4,
      column: 11,
      position: 48,
      endLine: 4,
      endColumn: 15,
      endPosition: 52,
    });
    expect(sourceMap.lookup("items.1.name")).toStrictEqual(sourceMap.lookup(["items", 1, "name"]));
    expect(sourceMap.lookup("items.2")).toBeUndefined();
  });

  it("keeps dotted keys, nested keys and the root apart", () => {
    const yaml = `"a.b": 1\na:\n  b: 2`;
    const { sourceMap } = YamlSourceMap.parseWithSourceMap(yaml);

    expect(sourceMap.getPaths()).toStrictEqual([[], ["a.b"], ["a"], ["a", "b"]]);
    expect(locate(sourceMap, ["a.b"]).line).toBe(1);
    expect(locate(sourceMap, ["a", "b"]).line).toBe(3);
    // A string path is always split on dots.
    expect(locate(sourceMap, "a.b").line).toBe(3);
  });

  it("does not confuse an empty key with the root", () => {
    const { sourceMap } = YamlSourceMap.parseWithSourceMap(`"": 1`);

    expect(sourceMap.getPaths()).toStrictEqual([[], [""]]);
    expect(locate(sourceMap, []).position).toBe(0);
    expect(locate(sourceMap, "")).toStrictEqual(locate(sourceMap, []));
    expect(locate(sourceMap, [""]).position).toBe(4);
  });

  it("locates keys separately from values", () => {
    const yaml = `foo:\n  bar: 1`;
    const { sourceMap } = YamlSourceMap.parseWithSourceMap(yaml);

    expect(sourceMap.lookupKey("foo.bar")).toStrictEqual({
      line: 2,
      column: 3,
      position: 7,
      endLine: 2,
      endColumn: 6,
      endPosition: 10,
    });
    expect(sourceMap.lookupKey("foo")?.position).toBe(0);
    expect(sourceMap.lookupKey([])).toBeUndefined();
    expect(sourceMap.lookupKey("missing")).toBeUndefined();
  });

  it("has no key location for sequence items", () => {
    const { sourceMap } = YamlSourceMap.parseWithSourceMap(`items:\n  - a`);

    expect(sourceMap.lookup("items.0")).toBeDefined();
    expect(sourceMap.lookupKey("items.0")).toBeUndefined();
  });

  it("reports where a value that spans several lines ends", () => {
    const yaml = `list: [1,\n  2]`;
    const { sourceMap } = YamlSourceMap.parseWithSourceMap(yaml);

    expect(sourceMap.lookup("list")).toStrictEqual({
      line: 1,
      column: 7,
      position: 6,
      endLine: 2,
      endColumn: 5,
      endPosition: 14,
    });
  });

  it("records an alias where it is written and does not follow it", () => {
    const yaml = `base: &b\n  x: 1\ncopy: *b`;
    const { sourceMap, data } = YamlSourceMap.parseWithSourceMap(yaml);

    expect(data).toEqual({ base: { x: 1 }, copy: { x: 1 } });
    expect(sourceMap.getPaths()).toStrictEqual([[], ["base"], ["base", "x"], ["copy"]]);
    expect(locate(sourceMap, "copy").line).toBe(3);
  });

  it("skips entries whose key is not a plain scalar", () => {
    const yaml = `? [a, b]\n: x\nk: 1`;
    const { sourceMap } = YamlSourceMap.parseWithSourceMap(yaml);

    expect(sourceMap.getPaths()).toStrictEqual([[], ["k"]]);
  });

  it("creates errors that point at a value", () => {
    const yaml = `server:\n  port: 8080`;
    const { sourceMap } = YamlSourceMap.parseWithSourceMap(yaml);

    const error = sourceMap.createError("Invalid port value", ["server", "port"]);

    expect(error).toBeInstanceOf(YamlSourceMapError);
    expect(error.name).toBe("YamlSourceMapError");
    expect(error.message).toBe("Invalid port value (line 2, column 9)");
    expect(error.path).toStrictEqual(["server", "port"]);
    expect(error.location).toStrictEqual({
      line: 2,
      column: 9,
      position: 16,
      endLine: 2,
      endColumn: 13,
      endPosition: 20,
    });
  });

  it("creates errors without a location for unknown or missing paths", () => {
    const { sourceMap } = YamlSourceMap.parseWithSourceMap(`server:\n  port: 8080`);

    const missing = sourceMap.createError("Missing", "unknown.path");
    expect(missing.message).toBe("Missing");
    expect(missing.path).toStrictEqual(["unknown", "path"]);
    expect(missing.location).toBeUndefined();

    const general = sourceMap.createError("General error");
    expect(general.message).toBe("General error");
    expect(general.path).toBeUndefined();
    expect(general.location).toBeUndefined();
  });

  it("extracts node source text and individual lines (LF and CRLF)", () => {
    const yaml = `foo: "test value"\r\nsecond: line`;
    const { sourceMap } = YamlSourceMap.parseWithSourceMap(yaml);
    const loc = locate(sourceMap, "foo");

    expect(sourceMap.getSourceText(loc)).toBe('"test value"');
    expect(sourceMap.getSourceText(loc, 6)).toBe('"test ');
    expect(sourceMap.getLineText(1)).toBe('foo: "test value"');
    expect(sourceMap.getLineText(2)).toBe("second: line");
    expect(sourceMap.getLineText(0)).toBe("");
    expect(sourceMap.getLineText(-1)).toBe("");
    expect(sourceMap.getLineText(999)).toBe("");
  });

  it("handles empty and comment-only documents", () => {
    const empty = YamlSourceMap.parseWithSourceMap("");
    expect(empty.data).toBeNull();
    expect(empty.sourceMap.getPaths()).toStrictEqual([]);

    const comments = YamlSourceMap.parseWithSourceMap("# comment only");
    expect(comments.data).toBeNull();
    expect(comments.sourceMap.getPaths()).toStrictEqual([]);
  });

  it("gives the same locations for every parse of the same source", () => {
    const yaml = `foo:\n  bar: 1\n  baz: 2`;
    const first = YamlSourceMap.parseWithSourceMap(yaml);
    const second = YamlSourceMap.parseWithSourceMap(yaml);

    expect(second.sourceMap.lookup("foo.baz")).toStrictEqual(first.sourceMap.lookup("foo.baz"));
    expect(second.sourceMap.getLineText(3)).toBe("  baz: 2");
  });
});

describe("parse errors", () => {
  const invalid = [
    ["a duplicate key", "a: 1\na: 2"],
    ["several documents", "a: 1\n---\nb: 2"],
  ] as const;

  it.each(invalid)("throws on %s", (_name, yaml) => {
    expect(() => YamlSourceMap.parseWithSourceMap(yaml)).toThrow();
  });

  it.each(invalid)(
    "keeps the errors on the document for %s when throwOnError is false",
    (_name, yaml) => {
      const { document } = YamlSourceMap.parseWithSourceMap(yaml, { throwOnError: false });

      expect(document.errors.length).toBeGreaterThan(0);
    },
  );
});
