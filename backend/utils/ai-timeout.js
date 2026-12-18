const { AsyncLocalStorage } = require('node:async_hooks');

const aiContext = new AsyncLocalStorage();

const AI_TIMEOUTS = {
    REQUEST: 30000,
    CONVERSATION: 90000
};

// Délai partagé entre les appels d'une conversation
function runWithAITimeout(callback) {
    const signal = AbortSignal.timeout(
        AI_TIMEOUTS.CONVERSATION
    );

    return aiContext.run(signal, callback);
}

// Options de chaque appel au SDK
function getAIOptions() {
    const globalSignal = aiContext.getStore();

    globalSignal?.throwIfAborted();

    const localSignal = AbortSignal.timeout(
        AI_TIMEOUTS.REQUEST
    );

    return {
        timeout: AI_TIMEOUTS.REQUEST,
        maxRetries: 0,
        signal: globalSignal
            ? AbortSignal.any([globalSignal, localSignal])
            : localSignal
    };
}

module.exports = {
    runWithAITimeout,
    getAIOptions,
    AI_TIMEOUTS
};