/* eslint-disable @typescript-eslint/no-explicit-any */

interface IteratorLike<T = unknown> {
  next: () => IteratorResult<T, any>;
  [Symbol.iterator]?: () => IteratorLike<T>;
}

function getIntrinsicIteratorPrototype(): Record<string | symbol, any> {
  try {
    const arrayIterator = [][Symbol.iterator]();
    const arrayIteratorProto = Object.getPrototypeOf(arrayIterator);
    const iteratorProto = arrayIteratorProto
      ? Object.getPrototypeOf(arrayIteratorProto)
      : null;
    if (iteratorProto && iteratorProto !== Object.prototype) {
      return iteratorProto as Record<string | symbol, any>;
    }
  } catch {
    // Fallback to a fresh prototype object below
  }

  const fallbackProto: Record<string | symbol, any> = {};
  fallbackProto[Symbol.iterator] = function (this: unknown) {
    return this;
  };
  return fallbackProto;
}

function defineHelperIfMissing(
  proto: Record<string | symbol, any>,
  name: string,
  fn: (...args: any[]) => any,
): void {
  if (typeof proto[name] === 'function') {
    return;
  }
  try {
    Object.defineProperty(proto, name, {
      value: fn,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  } catch {
    // Ignore non-extensible intrinsic prototypes
  }
}

function collectFromIterator(source: unknown): unknown[] {
  if (source == null) {
    return [];
  }
  if (
    typeof (source as Iterable<unknown>)[Symbol.iterator] === 'function'
  ) {
    return Array.from(source as Iterable<unknown>);
  }
  if (typeof (source as IteratorLike).next === 'function') {
    const items: unknown[] = [];
    const iter = source as IteratorLike;
    while (true) {
      const step = iter.next();
      if (!step || step.done) {
        break;
      }
      items.push(step.value);
    }
    return items;
  }
  return Array.from(source as ArrayLike<unknown>);
}

function createArrayBackedIterator(
  items: unknown[],
  proto: Record<string | symbol, any>,
): IteratorLike {
  let index = 0;
  const iteratorObj = Object.create(proto) as IteratorLike;
  iteratorObj.next = (): IteratorResult<unknown> => {
    if (index < items.length) {
      return { value: items[index++], done: false };
    }
    return { value: undefined, done: true };
  };
  iteratorObj[Symbol.iterator] = () => iteratorObj;
  return iteratorObj;
}

export function installIteratorPolyfill(
  target: Record<string, any> = globalThis as Record<string, any>,
): void {
  const iteratorProto = getIntrinsicIteratorPrototype();

  if (typeof target.Iterator === 'undefined') {
    const IteratorPolyfill = function Iterator(this: unknown) {
      if ((new.target as unknown) === (IteratorPolyfill as unknown)) {
        throw new TypeError('Abstract class Iterator not directly constructable');
      }
    } as unknown as {
      new (): unknown;
      prototype: Record<string | symbol, any>;
      from: (value: unknown) => IteratorLike;
    };

    IteratorPolyfill.prototype = iteratorProto;

    Object.defineProperty(target, 'Iterator', {
      value: IteratorPolyfill,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }

  const IteratorCtor = target.Iterator as {
    prototype?: Record<string | symbol, any>;
    from?: (value: unknown) => IteratorLike;
  };

  if (!IteratorCtor.prototype) {
    IteratorCtor.prototype = iteratorProto;
  }

  const activeProto = IteratorCtor.prototype;

  if (typeof IteratorCtor.from !== 'function') {
    Object.defineProperty(IteratorCtor, 'from', {
      value: function from(value: unknown): IteratorLike {
        if (value == null) {
          throw new TypeError('Iterator.from called on null or undefined');
        }
        const items = collectFromIterator(value);
        return createArrayBackedIterator(items, activeProto);
      },
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }

  defineHelperIfMissing(activeProto, 'toArray', function (this: unknown) {
    return collectFromIterator(this);
  });

  defineHelperIfMissing(activeProto, 'join', function (this: unknown, separator?: string) {
    return collectFromIterator(this).join(separator);
  });

  defineHelperIfMissing(
    activeProto,
    'map',
    function (this: unknown, mapper: (value: unknown, index: number) => unknown) {
      const items = collectFromIterator(this).map((v, i) => mapper(v, i));
      return createArrayBackedIterator(items, activeProto);
    },
  );

  defineHelperIfMissing(
    activeProto,
    'filter',
    function (this: unknown, predicate: (value: unknown, index: number) => unknown) {
      const items = collectFromIterator(this).filter((v, i) => Boolean(predicate(v, i)));
      return createArrayBackedIterator(items, activeProto);
    },
  );

  defineHelperIfMissing(
    activeProto,
    'flatMap',
    function (this: unknown, mapper: (value: unknown, index: number) => unknown) {
      const source = collectFromIterator(this);
      const out: unknown[] = [];
      for (let i = 0; i < source.length; i += 1) {
        const mapped = mapper(source[i], i);
        out.push(...collectFromIterator(mapped));
      }
      return createArrayBackedIterator(out, activeProto);
    },
  );

  defineHelperIfMissing(activeProto, 'take', function (this: unknown, limit: number) {
    const count = Math.max(0, Math.floor(Number(limit) || 0));
    return createArrayBackedIterator(collectFromIterator(this).slice(0, count), activeProto);
  });

  defineHelperIfMissing(activeProto, 'drop', function (this: unknown, limit: number) {
    const count = Math.max(0, Math.floor(Number(limit) || 0));
    return createArrayBackedIterator(collectFromIterator(this).slice(count), activeProto);
  });

  defineHelperIfMissing(
    activeProto,
    'forEach',
    function (this: unknown, fn: (value: unknown, index: number) => void) {
      collectFromIterator(this).forEach((v, i) => fn(v, i));
    },
  );

  defineHelperIfMissing(
    activeProto,
    'some',
    function (this: unknown, predicate: (value: unknown, index: number) => unknown) {
      return collectFromIterator(this).some((v, i) => Boolean(predicate(v, i)));
    },
  );

  defineHelperIfMissing(
    activeProto,
    'every',
    function (this: unknown, predicate: (value: unknown, index: number) => unknown) {
      return collectFromIterator(this).every((v, i) => Boolean(predicate(v, i)));
    },
  );

  defineHelperIfMissing(
    activeProto,
    'find',
    function (this: unknown, predicate: (value: unknown, index: number) => unknown) {
      return collectFromIterator(this).find((v, i) => Boolean(predicate(v, i)));
    },
  );

  defineHelperIfMissing(
    activeProto,
    'reduce',
    function (
      this: unknown,
      reducer: (acc: unknown, value: unknown, index: number) => unknown,
      ...rest: unknown[]
    ) {
      const items = collectFromIterator(this);
      if (rest.length > 0) {
        return items.reduce((acc, v, i) => reducer(acc, v, i), rest[0]);
      }
      if (items.length === 0) {
        throw new TypeError('Reduce of empty iterator with no initial value');
      }
      return items.reduce((acc, v, i) => reducer(acc, v, i));
    },
  );
}

installIteratorPolyfill();
