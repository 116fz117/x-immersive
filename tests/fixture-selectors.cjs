// The fixture implements the subset of CSS selectors used by the tested DOM
// paths. Reject unsupported syntax rather than silently passing a broken test.
const cache = new Map();

function attributeMatcher(token) {
    const match = /^\[([\w-]+)(?:([*^$~]?=)(?:"([^"]*)"|'([^']*)'|([^\s\]]+)))?\]$/.exec(token);
    if (!match) throw new Error('Unsupported fixture attribute selector: ' + token);
    const [, name, operator, doubleQuoted, singleQuoted, bare] = match;
    const expected = doubleQuoted ?? singleQuoted ?? bare;
    return element => {
        const value = element.getAttribute(name);
        if (value === null) return false;
        switch (operator) {
            case undefined: return true;
            case '=': return value === expected;
            case '*=': return value.includes(expected);
            case '^=': return value.startsWith(expected);
            case '$=': return value.endsWith(expected);
            case '~=': return value.split(/\s+/).includes(expected);
        }
    };
}

function predicate(token) {
    if (token === '*') return () => true;
    if (token === ':disabled') return element => element.disabled;
    if (token === ':popover-open') return element => element.open;
    if (token.startsWith(':not(')) {
        const excluded = compile(token.slice(5, -1));
        return element => !excluded(element);
    }
    if (token[0] === '[') return attributeMatcher(token);
    if (token[0] === '#') return element => element.id === token.slice(1);
    if (token[0] === '.') return element => element.classList.contains(token.slice(1));
    if (/^[\w-]+$/.test(token)) return element => element.tagName === token.toUpperCase();
    throw new Error('Unsupported fixture selector: ' + token);
}

function matchesChain(element, chain, index = chain.length - 1) {
    if (!element || !chain[index].checks.every(check => check(element))) return false;
    if (index === 0) return true;
    if (chain[index].relation === '>') return matchesChain(element.parentElement, chain, index - 1);
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        if (matchesChain(ancestor, chain, index - 1)) return true;
    }
    return false;
}

function compile(selector) {
    if (cache.has(selector)) return cache.get(selector);
    const text = selector.trim();
    const tokens = /\s*,\s*|\s*>\s*|\s+|:not\([^()]+\)|:[\w-]+|\[[^\]]+\]|[.#]?[\w-]+|\*/gy;
    const groups = [];
    let group = [], checks = [], relation = '', offset = 0;
    function finishCompound() {
        if (!checks.length) throw new Error('Incomplete fixture selector: ' + selector);
        group.push({checks, relation});
        checks = [];
    }
    while (offset < text.length) {
        const match = tokens.exec(text);
        if (!match) throw new Error('Unsupported fixture selector: ' + text.slice(offset));
        offset = tokens.lastIndex;
        const token = match[0].trim();
        if (token === ',' || token === '>' || token === '') {
            finishCompound();
            if (token === ',') {
                groups.push(group);
                group = [];
            }
            relation = token;
        } else {
            checks.push(predicate(token));
        }
    }
    finishCompound();
    groups.push(group);
    const result = element => groups.some(chain => matchesChain(element, chain));
    cache.set(selector, result);
    return result;
}

module.exports = (element, selector) => compile(selector)(element);
