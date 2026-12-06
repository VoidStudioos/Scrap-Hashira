/**
 * Collects the main Document plus any accessible Open Shadow DOM roots and
 * same-origin / srcdoc iframe Documents within safe traversal bounds.
 */
export function collectRoots(document: Document, expectedOrigin?: string): ParentNode[] {
  const roots: ParentNode[] = [document];
  const seen = new Set<ParentNode>([document]);

  const walk = (root: ParentNode, depth: number) => {
    if (depth > 4 || roots.length >= 80) return;
    let els: NodeListOf<Element> | Element[];
    try {
      els = root.querySelectorAll('*');
    } catch {
      return;
    }
    const maxScan = Math.min(els.length, 6000);
    for (let i = 0; i < maxScan && roots.length < 80; i++) {
      const el = els[i]!;
      if (el.shadowRoot && !seen.has(el.shadowRoot)) {
        seen.add(el.shadowRoot);
        roots.push(el.shadowRoot);
        walk(el.shadowRoot, depth + 1);
      }
      if (el.tagName === 'IFRAME') {
        try {
          const frame = el as HTMLIFrameElement;
          const childDoc = frame.contentDocument;
          if (childDoc && !seen.has(childDoc)) {
            const frameUrl = childDoc.location?.href || '';
            const frameOrigin = childDoc.location?.origin || '';
            const sameOrigin =
              !expectedOrigin ||
              frameOrigin === expectedOrigin ||
              frameUrl === 'about:srcdoc' ||
              frameUrl === 'about:blank';
            if (sameOrigin && childDoc.body) {
              seen.add(childDoc);
              roots.push(childDoc);
              walk(childDoc, depth + 1);
            }
          }
        } catch {
          /* cross-origin or sandboxed iframe: skip safely */
        }
      }
    }
  };

  walk(document, 0);
  return roots;
}

/**
 * Runs querySelectorAll across all collected document, shadow, and same-origin
 * iframe roots, deduplicating elements in discovery order.
 */
export function queryAllDeep<T extends Element = Element>(
  roots: ParentNode[],
  selector: string,
  limit = 10000,
): T[] {
  const out: T[] = [];
  const seen = new Set<Element>();
  for (const root of roots) {
    try {
      const matched = root.querySelectorAll<T>(selector);
      for (const el of matched) {
        if (!seen.has(el)) {
          seen.add(el);
          out.push(el);
          if (out.length >= limit) return out;
        }
      }
    } catch {
      /* ignore invalid selector for specific root */
    }
  }
  return out;
}
