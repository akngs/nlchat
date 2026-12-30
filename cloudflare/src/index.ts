import { handleApiRequest } from './api';

interface WorkerEnv {
	ASSETS: Fetcher;
}

export default {
	async fetch(request: Request, env: WorkerEnv): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname.startsWith('/api/')) {
			return handleApiRequest(request);
		}
		return env.ASSETS.fetch(request);
	}
};
