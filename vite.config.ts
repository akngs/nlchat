import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { handleApiRequest } from './cloudflare/src/api';

function nlchatApiDev(openAiApiKey: string | undefined): Plugin {
	return {
		name: 'nlchat-api-dev',
		configureServer(server) {
			server.middlewares.use(async (req, res, next) => {
				const rawUrl = req.url ?? '';
				if (!rawUrl.startsWith('/api/')) {
					next();
					return;
				}
				const proto = 'http';
				const host = req.headers.host || '127.0.0.1';
				const fullUrl = `${proto}://${host}${rawUrl}`;
				const abortController = new AbortController();
				res.on('close', () => {
					if (!res.writableEnded) abortController.abort();
				});

				try {
					const method = req.method || 'GET';
					const headers = new Headers();
					for (const [k, v] of Object.entries(req.headers)) {
						if (v === undefined) continue;
						if (Array.isArray(v)) {
							for (const item of v) headers.append(k, item);
						} else {
							headers.set(k, v);
						}
					}

					let body: Buffer | undefined;
					if (method !== 'GET' && method !== 'HEAD') {
						const chunks: Buffer[] = [];
						for await (const chunk of req) {
							chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
						}
						body = Buffer.concat(chunks);
					}

					const webReq = new Request(fullUrl, {
						method,
						headers,
						body: body ? new Uint8Array(body) : undefined,
						signal: abortController.signal
					});

					const webRes = await handleApiRequest(webReq, { OPENAI_API_KEY: openAiApiKey });
					res.statusCode = webRes.status;
					webRes.headers.forEach((value, key) => {
						res.setHeader(key, value);
					});
					const arrayBuf = await webRes.arrayBuffer();
					res.end(Buffer.from(arrayBuf));
				} catch (err) {
					if (!res.headersSent) {
						res.statusCode = 500;
						res.setHeader('Content-Type', 'application/json; charset=utf-8');
					}
					if (!res.writableEnded) {
						res.end(
							JSON.stringify({
								ok: false,
								error: err instanceof Error ? err.message : 'Internal server error'
							})
						);
					}
				}
			});
		}
	};
}

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, process.cwd(), '');
	return {
		plugins: [nlchatApiDev(env.OPENAI_API_KEY), sveltekit()],
		define: {
			PACKAGE_VERSION: JSON.stringify('3.2.1')
		},
		optimizeDeps: {
			esbuildOptions: {
				define: {
					PACKAGE_VERSION: JSON.stringify('3.2.1')
				}
			}
		},
		server: {
			allowedHosts: ['.ts.net']
		},
		preview: {
			allowedHosts: ['.ts.net']
		}
	};
});
