import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
	accountId: 'b63fe17d0d9d0985e280b4f967131783',
	worker: {
		name: 'nlchat',
		entrypoint: './src/index.ts',
		compatibilityDate: '2026-12-30',
		compatibilityFlags: ['nodejs_compat'],
		domains: ['nlchat.g15e.com'],
		assets: {
			notFoundHandling: 'single-page-application',
			runWorkerFirst: ['/api/*']
		},
		observability: {
			enabled: true,
			logs: {
				enabled: true,
				invocationLogs: true,
				persist: true
			},
			traces: {
				enabled: true,
				persist: true
			}
		},
		env: {
			ASSETS: bindings.assets(),
			OPENAI_API_KEY: bindings.secret()
		}
	}
});
