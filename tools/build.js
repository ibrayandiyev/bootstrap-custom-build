#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const sass = require('sass');
const postcss = require('postcss');
const autoprefixer = require('autoprefixer');
const cssnano = require('cssnano');
const esbuild = require('esbuild');

const projectRoot = __dirname ? path.resolve(__dirname, '..') : process.cwd();
const assetsDir = path.join(projectRoot, 'assets');
const scssRoot = path.join(assetsDir, 'stylesheets');
const jsRoot = path.join(assetsDir, 'javascripts', 'bootstrap');
const distDir = path.join(projectRoot, 'dist');
const distCss = path.join(distDir, 'css');
const distJs = path.join(distDir, 'js');
const distFonts = path.join(distDir, 'fonts');

function ensureDirSync(p) {
	if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}

function readJSON(file) {
	return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function compileSassToCss(contents) {
	const logger = {
		warn: () => {},
		debug: () => {}
	};
	return sass.compileString(contents, {
		loadPaths: [scssRoot],
		style: 'expanded',
		quietDeps: true,
		logger,
		silenceDeprecations: ['import', 'global-builtin', 'color-functions', 'slash-div']
	}).css;
}

async function writeCssVariants(baseName, css) {
	ensureDirSync(distCss);
	const unminPath = path.join(distCss, `${baseName}.css`);
	const unminMapPath = `${unminPath}.map`;
	const minPath = path.join(distCss, `${baseName}.min.css`);
	const minMapPath = `${minPath}.map`;

	const unmin = await postcss([autoprefixer])
		.process(css, {
			from: `${baseName}.css`,
			to: `${baseName}.css`,
			map: { inline: false, annotation: true }
		});
	fs.writeFileSync(unminPath, unmin.css);
	if (unmin.map) fs.writeFileSync(unminMapPath, unmin.map.toString());

	const min = await postcss([autoprefixer, cssnano])
		.process(css, {
			from: `${baseName}.css`,
			to: `${baseName}.min.css`,
			map: { inline: false, annotation: true }
		});
	fs.writeFileSync(minPath, min.css);
	if (min.map) fs.writeFileSync(minMapPath, min.map.toString());

	return { css: unminPath, cssMin: minPath };
}

async function buildCoreCss(cfg) {
	const cssCfg = cfg.css || {};
	const variablesFile = cssCfg.variablesFile ? cssCfg.variablesFile : '';
	const iconFontPath = '../fonts/';
	const entry = cssCfg.entry || 'bootstrap';

	const banner = `/* Generated from Bootstrap 3.4.1 with custom modules */`;
	let contents = `${banner}\n`;
	// Import user variables first so they override Bootstrap's !default
	if (variablesFile) {
		contents += `@import "${variablesFile}";\n`;
	}
	// Set icon font path override before any imports
	contents += `$icon-font-path: "${iconFontPath}";\n`;

	if (entry) {
		// Build from entry file (e.g., _bootstrap.scss). You can comment imports there.
		contents += `@import "${entry}";\n`;
	} else {
		// Fallback: explicit include list
		const includeList = Array.isArray(cssCfg.include) ? cssCfg.include : [];
		includeList.forEach((imp) => {
			contents += `@import "${imp}";\n`;
		});
	}

	const css = compileSassToCss(contents);
	return writeCssVariants('bootstrap', css);
}

async function buildThemeCss(cfg) {
	const themePartial = path.join(scssRoot, 'bootstrap', '_theme.scss');
	if (!fs.existsSync(themePartial)) return null;
	const variablesFile = cfg.css && cfg.css.variablesFile ? cfg.css.variablesFile : '';
	const iconFontPath = '../fonts/';

	let contents = '';
	if (variablesFile) {
		contents += `@import "${variablesFile}";\n`;
	}
	contents += `$icon-font-path: "${iconFontPath}";\n`;
	contents += `@import "bootstrap/mixins";\n`;
	contents += `@import "bootstrap/theme";\n`;

	const css = compileSassToCss(contents);
	return writeCssVariants('bootstrap-theme', css);
}

function copyFonts() {
	const srcFonts = path.join(assetsDir, 'fonts', 'bootstrap');
	ensureDirSync(distFonts);
	if (!fs.existsSync(srcFonts)) return;
	for (const file of fs.readdirSync(srcFonts)) {
		fs.copyFileSync(path.join(srcFonts, file), path.join(distFonts, file));
	}
}

function buildJs(cfg) {
	const jsCfg = cfg.js || {};
	const entry = jsCfg.entry; // e.g., 'bootstrap.entry'
	if (entry) {
		// Use single entry file under assets/javascripts (without extension)
		ensureDirSync(distJs);
		const entryPath = path.join(assetsDir, 'javascripts', `${entry}.js`);
		const commonEsbuild = {
			entryPoints: [entryPath],
			bundle: true,
			format: 'iife',
			platform: 'browser',
			globalName: 'bootstrap',
			external: ['jquery'],
			sourcemap: true,
			target: ['es5'],
			banner: { js: '/*! Bootstrap 3.4.1 custom bundle - requires jQuery on window */' }
		};
		return Promise.all([
			esbuild.build({ ...commonEsbuild, minify: false, outfile: path.join(distJs, 'bootstrap.js') }),
			esbuild.build({ ...commonEsbuild, minify: true, outfile: path.join(distJs, 'bootstrap.min.js') })
		]).then(() => ({ js: path.join(distJs, 'bootstrap.js'), jsMin: path.join(distJs, 'bootstrap.min.js') }));
	}

	const includeList = jsCfg && Array.isArray(jsCfg.include) ? jsCfg.include : [];
	if (includeList.length === 0) return Promise.resolve(null);

	const tempEntry = path.join(projectRoot, '.tmp-bootstrap-entry.js');
	const ordered = includeList.map(name => path.join(jsRoot, `${name}.js`));
	const entryContent = ordered.map(p => `import "${p.replace(/\\/g, '/')}";`).join('\n');
	ensureDirSync(path.dirname(tempEntry));
	fs.writeFileSync(tempEntry, entryContent);

	ensureDirSync(distJs);

	const commonEsbuild = {
		entryPoints: [tempEntry],
		bundle: true,
		format: 'iife',
		platform: 'browser',
		globalName: 'bootstrap',
		external: ['jquery'],
		sourcemap: true,
		target: ['es5'],
		banner: { js: '/*! Bootstrap 3.4.1 custom bundle - requires jQuery on window */' }
	};

	return Promise.all([
		esbuild.build({ ...commonEsbuild, minify: false, outfile: path.join(distJs, 'bootstrap.js') }),
		esbuild.build({ ...commonEsbuild, minify: true, outfile: path.join(distJs, 'bootstrap.min.js') })
	]).then(() => {
		fs.unlinkSync(tempEntry);
		return { js: path.join(distJs, 'bootstrap.js'), jsMin: path.join(distJs, 'bootstrap.min.js') };
	});
}

async function run() {
	const cfgPath = path.join(projectRoot, 'build.config.json');
	const cfg = readJSON(cfgPath);
	ensureDirSync(distDir);
	copyFonts();
	const core = await buildCoreCss(cfg);
	const theme = await buildThemeCss(cfg);
	const jsOut = await buildJs(cfg);
	console.log('Built:', { css: core, theme, js: jsOut });
}

run().catch((err) => {
	console.error(err);
	process.exit(1);
});
