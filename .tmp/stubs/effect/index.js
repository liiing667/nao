// Test-only stand-in for the Effect runtime. Code under test in the backend service suites only imports Effect at
// module load time; real Effect programs run through effect-runtime, which these suites never drive. The stub keeps
// the fluent/pipe surface callable and bridges to ordinary promises when something does run.

function makeEffect(executor) {
	const effect = {
		__effect: true,
		executor,
		pipe(...operators) {
			return operators.reduce((current, operator) => operator(current), this);
		},
		then(onFulfilled, onRejected) {
			return Promise.resolve()
				.then(executor)
				.then(onFulfilled, onRejected);
		},
		catch(onRejected) {
			return Promise.resolve(this).catch(onRejected);
		},
	};
	return effect;
}

function syncEffect(value) {
	return makeEffect(() => value);
}

const fluentMethods = [
	'andThen',
	'asVoid',
	'catch',
	'delay',
	'forever',
	'scoped',
	'forkScoped',
	'map',
	'tap',
	'provide',
];

const Effect = new Proxy(
	{
		gen: (builder) => syncEffect(builder ? undefined : undefined),
		tryPromise: ({ try: run }) => makeEffect((signal) => run(signal)),
		sync: (run) => makeEffect(() => run()),
		promise: (run) => makeEffect((signal) => run(signal)),
		callback: () => syncEffect(undefined),
		void: syncEffect(undefined),
		succeed: (value) => syncEffect(value),
		fail: (error) => makeEffect(() => Promise.reject(error)),
		runPromise: (effectValue) => Promise.resolve(effectValue),
		runSync: (effectValue) => effectValue?.executor?.(),
		clockWith: (run) => syncEffect(run),
	},
	{
		get(target, property) {
			if (property in target) {
				return target[property];
			}
			if (property === 'gen') {
				return (builder) => makeEffect(() => {
					const yieldValue = (effectValue) => Promise.resolve(effectValue);
					const generator = builder({ yield: yieldValue });
					return stepGenerator(generator);
				});
			}
			// Every remaining static (delay/forever/...) becomes an operator builder; every method on an effect
			// instance returns the effect itself so chains and pipes stay inert but loadable.
			return (...args) =>
				(effectValue) =>
					effectValue && effectValue.__effect
						? makeEffect(effectValue.executor)
						: syncEffect(args[0]);
		},
	},
);

async function stepGenerator(generator) {
	let next = generator.next();
	while (!next.done) {
		next = generator.next(await next.value);
	}
	return next.value;
}

// Give every effect instance the fluent methods the codebase calls directly (effect.delay(...), effect.pipe(...)).
for (const method of fluentMethods) {
	if (!(method in Effect)) {
		Effect[method] = (...args) => (effectValue) => makeEffect(effectValue?.executor ?? (() => args[0]));
	}
}

export const Duration = {
	toMillis: (duration) => (typeof duration === 'number' ? duration : duration?.milliseconds ?? 0),
};

export const Schedule = {
	forever: {},
	spaced: () => ({}),
	intersect: () => ({}),
};

export const Fiber = {
	interrupt: () => syncEffect(undefined),
};

export const FiberSet = {
	make: () => syncEffect(new Set()),
	run: () => syncEffect(undefined),
};

export const Layer = {
	mergeAll: (...layers) => makeLayer({ layers }),
	succeed: (tag, value) => makeLayer({ tag, value }),
	effect: (tag, effectValue) => makeLayer({ tag, effectValue }),
	sync: (tag, run) => makeLayer({ tag, run }),
	provide: (layer) => (layerValue) => layerValue,
};

function makeLayer(value) {
	return { ...value, pipe(...operators) {
		return operators.reduce((current, operator) => operator(current), this);
	} };
}

export const ManagedRuntime = {
	make: () => ({
		runPromise: (effectValue) => Promise.resolve(effectValue),
		runSync: (effectValue) => effectValue?.executor?.(),
	}),
};

export const Context = {
	Service: () => () => class EffectService {},
};

export const Clock = {
	Clock: Symbol('Clock'),
};

export const Tracer = {
	Tracer: Symbol('Tracer'),
	make: () => ({}),
};

export { Effect };
export default { Effect, Duration, Schedule, Fiber, FiberSet, Layer, ManagedRuntime, Context, Clock, Tracer };
