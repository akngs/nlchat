import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';
import { handleApiRequest } from './cloudflare/src/api';

function nlchatApiDev(): Plugin {
	return {
		name: 'nlchat-api-dev',
		configureServer(server) {
			server.middlewares.use(async (req, res, next) => {
				const rawUrl = req.url ?? '';
				if (!rawUrl.startsWith('/api/')) {
					next();
					return;
				}
				const xfProto = req.headers['x-forwarded-proto'];
				const proto =
					(Array.isArray(xfProto) ? xfProto[0] : xfProto)?.split(',')[0]?.trim().toLowerCase() ===
					'https'
						? 'https'
						: 'http';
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

					const webRes = await handleApiRequest(webReq);
					res.statusCode = webRes.status;
					const setCookies =
						typeof (webRes.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie ===
						'function'
							? (webRes.headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
							: [];
					webRes.headers.forEach((value, key) => {
						if (key.toLowerCase() === 'set-cookie') return;
						res.setHeader(key, value);
					});
					if (setCookies.length > 0) {
						res.setHeader('set-cookie', setCookies);
					}
					if (webRes.body) {
						res.flushHeaders?.();
						const reader = webRes.body.getReader();
						try {
							while (true) {
								if (res.writableEnded || abortController.signal.aborted) {
									await reader.cancel().catch(() => {});
									break;
								}
								const { value, done } = await reader.read();
								if (done) break;
								if (value && value.byteLength > 0 && !res.writableEnded) {
									res.write(Buffer.from(value));
								}
							}
						} finally {
							reader.releaseLock();
						}
						if (!res.writableEnded) res.end();
					} else {
						res.end();
					}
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

export default defineConfig({
	plugins: [nlchatApiDev(), sveltekit()],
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
});
