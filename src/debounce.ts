export interface Debounced {
	/** (Re)starts the delay; the wrapped function runs once it elapses without another call. */
	call(): void;
	cancel(): void;
}

export function debounce(fn: () => void, delayMs: number): Debounced {
	let timer: number | null = null;
	const cancel = () => {
		if (timer === null) return;
		window.clearTimeout(timer);
		timer = null;
	};
	return {
		call() {
			cancel();
			timer = window.setTimeout(() => {
				timer = null;
				fn();
			}, delayMs);
		},
		cancel,
	};
}
