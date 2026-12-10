import { state } from '../state.js';
import { configuredProviders } from '../../lib/ai.js';

export const configuredProvidersCount = () => configuredProviders(state.data.settings).length;
