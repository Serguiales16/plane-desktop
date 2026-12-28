import {build} from 'esbuild'
await build({entryPoints:{main:'src/main/main.ts',preload:'src/main/preload.ts','crop-preload':'src/main/crop-preload.ts'},bundle:true,format:'cjs',platform:'node',target:'node24',external:['electron'],outExtension:{'.js':'.cjs'},outdir:'out'})
