import { useAlert, useConfig } from '@dhis2/app-runtime'
import i18n from '@dhis2/d2-i18n'
import { useEffect, useRef } from 'react'
import { subscribeToCspViolations } from './cspViolations.js'

// Blocked items listed in the alert; the rest are counted
const MAX_LISTED = 3

const formatItems = (items) => {
    const listed = items
        .slice(0, MAX_LISTED)
        .map(({ directive, blocked }) => `${directive}: ${blocked}`)
        .join(', ')
    const more = items.length - MAX_LISTED
    return more > 0
        ? i18n.t('{{listed}} and {{count}} more', {
              listed,
              count: more,
              interpolation: { escapeValue: false },
          })
        : listed
}

const formatMessage = ({ appName, items, reportOnly }) =>
    reportOnly
        ? i18n.t(
              'The security policy would block content in {{appName}} ({{items}}).',
              {
                  appName,
                  items: formatItems(items),
                  interpolation: { escapeValue: false },
              }
          )
        : i18n.t(
              'The security policy blocked content in {{appName}} ({{items}}). Parts of the app may not work.',
              {
                  appName,
                  items: formatItems(items),
                  interpolation: { escapeValue: false },
              }
          )

/**
 * The global shell shows CSP violations of the app it hosts (dhis2-core posts
 * them to it). When the app runs on its own, outside the global shell, show
 * them here, as one warning alert listing what was blocked.
 *
 * Report-only violations (a policy being tried out) are only shown during
 * development.
 */
export const useCspViolationAlerts = ({ enabled }) => {
    const { appName } = useConfig()
    const { show } = useAlert(formatMessage, { warning: true })
    const latest = useRef({ show, appName })
    latest.current = { show, appName }

    useEffect(() => {
        if (!enabled) {
            return undefined
        }
        const showReportOnly = process.env.NODE_ENV === 'development'
        const items = []
        return subscribeToCspViolations((violation) => {
            if (violation.reportOnly && !showReportOnly) {
                return
            }
            items.push(violation)
            latest.current.show({
                appName: latest.current.appName,
                items: [...items],
                reportOnly: items.every((item) => item.reportOnly),
            })
        })
    }, [enabled])
}
