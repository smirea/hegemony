export interface LoggedAction {
	id: number;
	at: string;
	role?: string;
	type: string;
	label: string;
	payload?: unknown;
}

export interface ActionSession {
	id: string;
	createdAt: string;
	playerCount: number;
	actions: LoggedAction[];
}

const apiBase = '/api';

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(apiBase + path, {
		...init,
		headers: {
			'content-type': 'application/json',
			...init?.headers,
		},
	});
	const data = await response.json();
	if (!response.ok || data.ok === false) throw new Error(data.error ?? `Request failed: ${response.status}`);
	return data;
}

export async function createActionSession(playerCount: number) {
	const data = await apiJson<{ session: ActionSession }>('/sessions', {
		method: 'POST',
		body: JSON.stringify({ playerCount }),
	});
	return data.session;
}

export async function logSessionAction(
	sessionId: string,
	action: Omit<LoggedAction, 'id' | 'at'>,
): Promise<LoggedAction> {
	const data = await apiJson<{ action: LoggedAction }>(`/sessions/${sessionId}/actions`, {
		method: 'POST',
		body: JSON.stringify(action),
	});
	return data.action;
}

export async function getSessionActions(sessionId: string) {
	const data = await apiJson<{ actions: LoggedAction[] }>(`/sessions/${sessionId}/actions`);
	return data.actions;
}

export function assetUrl(path: string | null | undefined) {
	if (!path) return null;
	return `${apiBase}/assets/${path}`;
}
