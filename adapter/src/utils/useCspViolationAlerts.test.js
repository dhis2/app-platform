import { useAlerts } from '@dhis2/app-runtime'
import { AlertsProvider } from '@dhis2/app-service-alerts'
import { ConfigProvider } from '@dhis2/app-service-config'
import { act, render, screen } from '@testing-library/react'
import React from 'react'
import {
    blockedSource,
    resetCspViolations,
    toViolation,
} from './cspViolations.js'
import { useCspViolationAlerts } from './useCspViolationAlerts.js'

// jsdom has no SecurityPolicyViolationEvent; an Event with the same fields
// is enough for the listener
const violation = (fields) =>
    Object.assign(new Event('securitypolicyviolation'), {
        effectiveDirective: 'img-src',
        blockedURI: 'https://tile.openstreetmap.org/5/16/10.png',
        disposition: 'enforce',
        ...fields,
    })

const fire = (fields) =>
    act(() => {
        document.dispatchEvent(violation(fields))
    })

const AlertList = () => (
    <ul>
        {useAlerts().map((alert) => (
            <li key={alert.id} data-testid="alert">
                {alert.message}
            </li>
        ))}
    </ul>
)

const App = ({ enabled }) => {
    useCspViolationAlerts({ enabled })
    return <AlertList />
}

const renderApp = ({ enabled = true } = {}) =>
    render(
        <ConfigProvider
            config={{
                appName: 'Facility map',
                baseUrl: 'http://localhost:8080',
                apiVersion: 42,
            }}
        >
            <AlertsProvider>
                <App enabled={enabled} />
            </AlertsProvider>
        </ConfigProvider>
    )

describe('blockedSource and toViolation', () => {
    it('reduces a URL to its origin and keeps keywords', () => {
        expect(blockedSource('https://fonts.gstatic.com/s/roboto.woff2')).toBe(
            'https://fonts.gstatic.com'
        )
        expect(blockedSource('inline')).toBe('inline')
        expect(blockedSource('eval')).toBe('eval')
        expect(blockedSource('data:font/woff2;base64,AAAA')).toBe('data')
        expect(blockedSource('')).toBe('unknown')
    })

    it('uses the first word of the directive', () => {
        expect(
            toViolation({
                violatedDirective: 'script-src-elem https://x',
                blockedURI: 'inline',
                disposition: 'report',
            })
        ).toEqual({
            directive: 'script-src-elem',
            blocked: 'inline',
            reportOnly: true,
        })
    })
})

describe('useCspViolationAlerts', () => {
    beforeEach(() => {
        resetCspViolations()
    })

    it('shows violations from before it mounted, and new ones, in one alert', () => {
        fire({ effectiveDirective: 'script-src', blockedURI: 'eval' })
        renderApp()
        fire()
        fire()

        const alerts = screen.getAllByTestId('alert')
        expect(alerts).toHaveLength(1)
        expect(alerts[0].textContent).toBe(
            'The security policy blocked content in Facility map (script-src: eval, img-src: https://tile.openstreetmap.org). Parts of the app may not work.'
        )
    })

    it('shows nothing when disabled (inside the global shell or a plugin)', () => {
        renderApp({ enabled: false })
        fire()

        expect(screen.queryAllByTestId('alert')).toHaveLength(0)
    })

    it('ignores report-only violations outside development', () => {
        renderApp()
        fire({ disposition: 'report' })

        expect(screen.queryAllByTestId('alert')).toHaveLength(0)
    })
})
