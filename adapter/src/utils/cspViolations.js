// Collects Content-Security-Policy violations in this page, so the app can
// show them instead of leaving them only in the browser console.
//
// The listener is added when this module is first imported, before React
// renders, so violations while the app starts are not missed. They are kept
// until a subscriber (the alert hook) takes them.

const KEYWORD = /^[a-z][a-z-]{0,39}$/
const MAX_VIOLATIONS = 50

const buffer = []
const seen = new Set()
let subscriber = null

/** The blocked resource as an origin or a keyword (inline, eval, data, ...) */
export const blockedSource = (blockedURI) => {
    const value = String(blockedURI || '')
    if (KEYWORD.test(value)) {
        return value
    }
    try {
        const url = new URL(value)
        return url.origin !== 'null' ? url.origin : url.protocol.slice(0, -1)
    } catch (e) {
        return 'unknown'
    }
}

export const toViolation = (event) => {
    const directive = String(
        event.effectiveDirective || event.violatedDirective || ''
    ).split(' ')[0]
    return {
        directive: KEYWORD.test(directive) ? directive : 'unknown',
        blocked: blockedSource(event.blockedURI),
        reportOnly: event.disposition === 'report',
    }
}

export const handleViolationEvent = (event) => {
    const violation = toViolation(event)
    const key = `${violation.directive} ${violation.blocked}`
    if (seen.has(key) || seen.size >= MAX_VIOLATIONS) {
        return
    }
    seen.add(key)
    if (subscriber) {
        subscriber(violation)
    } else {
        buffer.push(violation)
    }
}

/**
 * Calls `callback` with each new violation, first with those collected before
 * subscribing. Returns an unsubscribe function.
 */
export const subscribeToCspViolations = (callback) => {
    subscriber = callback
    buffer.splice(0).forEach(callback)
    return () => {
        if (subscriber === callback) {
            subscriber = null
        }
    }
}

// For tests
export const resetCspViolations = () => {
    buffer.length = 0
    seen.clear()
    subscriber = null
}

if (typeof document !== 'undefined') {
    document.addEventListener('securitypolicyviolation', handleViolationEvent)
}
