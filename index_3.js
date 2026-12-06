/**
 * Context Indicator: standalone launcher.
 * The tool itself lives in context.js, so it can later be dropped into the Quick Tools hub unchanged.
 */
import * as context from './context.js';

jQuery(() => context.init());
