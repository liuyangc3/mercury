function escapeRegex(value: string): string {
  return value.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

export function globToRegExp(pattern: string): RegExp {
  const glob = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  let i = 0;
  let source = "^";

  while (i < glob.length) {
    const char = glob[i]!;
    if (char === "*" && glob[i + 1] === "*") {
      const after = glob[i + 2];
      if (after === "/") {
        source += "(?:.*/)?";
        i += 3;
        continue;
      }
      source += ".*";
      i += 2;
      continue;
    }
    if (char === "*") {
      source += "[^/]*";
      i += 1;
      continue;
    }
    if (char === "?") {
      source += "[^/]";
      i += 1;
      continue;
    }
    if (char === "[") {
      const end = glob.indexOf("]", i + 1);
      if (end !== -1) {
        source += glob.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    source += escapeRegex(char);
    i += 1;
  }

  source += "$";
  return new RegExp(source);
}

export function matchGlob(pattern: string, filePath: string): boolean {
  const path = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const glob = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!glob) return false;
  const regex = globToRegExp(glob);
  if (regex.test(path)) return true;
  if (!glob.includes("/")) {
    const base = path.split("/").pop() ?? path;
    return regex.test(base);
  }
  return false;
}

export function filterByGlob(paths: string[], pattern: string | undefined): string[] {
  if (!pattern?.trim()) return paths;
  return paths.filter((path) => matchGlob(pattern.trim(), path));
}
