import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(94);
Config.setOverwriteOutput(true);
// Set this when Remotion should use an installed Chrome instead of its own download.
if (process.env.CHROME_PATH) Config.setBrowserExecutable(process.env.CHROME_PATH);
