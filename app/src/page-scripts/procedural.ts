import {
  handlePseudoDirective,
  querySelectorAll,
  type AST,
} from '@ghostery/adblocker-extended-selectors';

/** A procedural rule: the elements of its selector are hidden or changed by its directive. */
export interface ProceduralRule {
  /** The selector of the elements, parsed. */
  readonly ast: AST;
  /** The attribute that the frame's style sheet hides, for hiding rules. */
  readonly attribute?: string;
  /** What to do with an element, such as removing it, for the other rules. */
  readonly directive?: AST;
}

/**
 * The content blocker's evaluator of procedural rules, such as `:has-text()`, with the evaluator
 * of the filter engine. The frame preload runs it in the isolated world of the scriptlets, 1001,
 * of a frame whose address has such rules, which the browser hands over with them (ADR 0076):
 * the page's own scripts can neither see, call nor change it. It applies the rules once the
 * document exists and again when it changes, at most every 100 ms: elements of a hiding rule
 * get the attribute that the style sheet hides, and other rules run their directive, such as
 * removing the element. Each rule handles an element once, so its own changes do not start it
 * again, and a rule that the evaluator cannot handle changes nothing.
 * @param rules - The procedural rules of the frame's address.
 */
export function run(rules: readonly ProceduralRule[]): void {
  const handled = rules.map(() => new WeakSet<Element>());
  // An image or a form of the page named `documentElement` hides that property of the document in
  // every world, but not the getter of this world.
  const rootOf = Object.getOwnPropertyDescriptor(Document.prototype, 'documentElement')?.get;
  const apply = (): void => {
    const root = rootOf?.call(document) as Element | null | undefined;
    if (root === null || root === undefined) return;
    rules.forEach((rule, index) => {
      const seen = handled[index];
      try {
        for (const element of querySelectorAll(root, rule.ast)) {
          if (seen === undefined || seen.has(element)) continue;
          seen.add(element);
          if (rule.directive !== undefined) handlePseudoDirective(element, rule.directive);
          else if (rule.attribute !== undefined) element.setAttribute(rule.attribute, '');
        }
      } catch {
        // A rule that the evaluator cannot handle changes nothing.
      }
    });
  };
  let scheduled = false;
  const schedule = (): void => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      apply();
    }, 100);
  };
  const start = (): void => {
    apply();
    new MutationObserver(schedule).observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'id'],
    });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}
