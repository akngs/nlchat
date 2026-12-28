import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [sveltekit()],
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
