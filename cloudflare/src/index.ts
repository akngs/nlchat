import { handleApiRequest } from './api';

interface WorkerEnv {
	ASSETS: Fetcher;
	OPENAI_API_KEY?: string;
}

export default {
	async fetch(request: Request, env: WorkerEnv): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname.startsWith('/api/')) {
			return handleApiRequest(request, env);
		}
		return env.ASSETS.fetch(request);
	}
};
