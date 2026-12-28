import { Provider } from '@dhis2/app-runtime'
import { getBaseUrlByAppName, setBaseUrlByAppName } from '@dhis2/pwa'
import PropTypes from 'prop-types'
import React, { useEffect, useMemo, useState } from 'react'
import { get } from '../utils/api.js'
import { parseDHIS2ServerVersion, parseVersion } from '../utils/parseVersion.js'
import { LoadingMask } from './LoadingMask.js'
import { LoginModal } from './LoginModal.js'
import { useOfflineInterface } from './OfflineInterfaceContext.js'

export const ServerVersionProvider = ({
    appName,
    appUrlSlug,
    appVersion,
    url, // url from env vars
    apiVersion,
    pwaEnabled,
    plugin,
    parentAlertsAdd,
    showAlertsInPlugin,
    loginApp,
    children,
}) => {
    const offlineInterface = useOfflineInterface()
    const [systemInfoState, setSystemInfoState] = useState({
        loading: true,
        error: undefined,
        systemInfo: undefined,
    })
    const [baseUrlState, setBaseUrlState] = useState({
        loading: !url,
        error: undefined,
        baseUrl: url,
    })
    const [userInfoState, setUserInfoState] = useState({
        // The login app has no user to load
        loading: !loginApp,
        error: undefined,
        userInfo: undefined,
    })
    // Skip this loading step in non-pwa apps
    const [offlineInterfaceLoading, setOfflineInterfaceLoading] =
        useState(pwaEnabled)
    const { systemInfo } = systemInfoState
    const { userInfo } = userInfoState
    const { baseUrl } = baseUrlState
    const serverVersion = useMemo(
        () =>
            systemInfo?.version
                ? parseDHIS2ServerVersion(systemInfo.version)
                : undefined,
        [systemInfo?.version]
    )
    const config = useMemo(
        () => ({
            appName,
            appUrlSlug,
            appVersion: parseVersion(appVersion),
            baseUrl,
            apiVersion: apiVersion || serverVersion?.minor,
            serverVersion,
            systemInfo,
            pwaEnabled,
        }),
        [
            appName,
            appUrlSlug,
            appVersion,
            baseUrl,
            apiVersion,
            serverVersion,
            systemInfo,
            pwaEnabled,
        ]
    )

    useEffect(() => {
        // if URL prop is not set, set state to error to show login modal.
        // Submitting valid login form with server and credentials reloads page,
        // ostensibly with a filled url prop (now persisted locally)
        if (!baseUrl) {
            // Use a function as the argument to avoid needing baseUrlState as
            // a dependency for useEffect
            setBaseUrlState((state) =>
                state.loading
                    ? state
                    : { loading: true, error: undefined, systemInfo: undefined }
            )
            // try getting URL from IndexedDB
            getBaseUrlByAppName(appName)
                .then((baseUrlFromDB) => {
                    if (baseUrlFromDB) {
                        // Set baseUrl in state if found in DB
                        setBaseUrlState({
                            loading: false,
                            error: undefined,
                            baseUrl: baseUrlFromDB,
                        })
                        return
                    }
                    // If no URL found in DB, try localStorage
                    // (previous adapter versions stored the base URL there)
                    const baseUrlFromLocalStorage =
                        window.localStorage.DHIS2_BASE_URL
                    if (baseUrlFromLocalStorage) {
                        setBaseUrlState({
                            loading: false,
                            error: undefined,
                            baseUrl: baseUrlFromLocalStorage,
                        })
                        // Also set it in IndexedDB for SW to access
                        return setBaseUrlByAppName({
                            appName,
                            baseUrl: baseUrlFromLocalStorage,
                        })
                    }
                    // If no base URL found in either, set error to show login modal
                    setBaseUrlState({
                        loading: false,
                        error: new Error('No url specified'),
                        baseUrl: undefined,
                    })
                })
                .catch((err) => {
                    console.error(err)
                    setBaseUrlState({
                        loading: false,
                        error: err,
                        baseUrl: undefined,
                    })
                })

            return
        }

        // If url IS set, try querying API to test authentication and get
        // server version. If it fails, set error to show login modal

        setSystemInfoState((state) =>
            state.loading
                ? state
                : { loading: true, error: undefined, systemInfo: undefined }
        )

        // version is available from api/loginConfig
        if (loginApp) {
            const requestLogin = get(`${baseUrl}/api/loginConfig`)
            requestLogin
                .then((loginConfig) => {
                    setSystemInfoState({
                        loading: false,
                        error: undefined,
                        systemInfo: {
                            version: loginConfig.apiVersion ?? '2.41',
                        },
                    })
                })
                .catch((e) => {
                    setSystemInfoState({
                        loading: false,
                        error: e,
                        systemInfo: undefined,
                    })
                })
            return
        }
        const request = get(`${baseUrl}/api/system/info`)
        request
            .then((systemInfo) => {
                setSystemInfoState({
                    loading: false,
                    error: undefined,
                    systemInfo: systemInfo,
                })
            })
            .catch((e) => {
                // Todo: If this is a network error, the app cannot load -- handle that gracefully here
                // if (e === 'Network error') { ... }
                setSystemInfoState({
                    loading: false,
                    error: e,
                    systemInfo: undefined,
                })
            })

        const userInfoRequest = get(`${baseUrl}/api/me`)
        userInfoRequest
            .then((userInfo) => {
                setUserInfoState({
                    loading: false,
                    error: undefined,
                    userInfo: userInfo,
                })
            })
            .catch((e) => {
                setUserInfoState({
                    loading: false,
                    error: e,
                    userInfo: undefined,
                })
            })

        return () => {
            request.abort()
            userInfoRequest.abort()
        }
    }, [appName, baseUrl, loginApp])

    useEffect(() => {
        if (pwaEnabled) {
            offlineInterface.ready.then(() => {
                setOfflineInterfaceLoading(false)
            })
        }
    }, [offlineInterface, pwaEnabled])

    // This needs to come before 'loading' case to show modal at correct times
    if (systemInfoState.error || userInfoState.error || baseUrlState.error) {
        return (
            <LoginModal
                appName={appName}
                baseUrl={baseUrl}
                loginApp={loginApp}
            />
        )
    }

    if (
        systemInfoState.loading ||
        userInfoState.loading ||
        baseUrlState.loading ||
        offlineInterfaceLoading
    ) {
        return <LoadingMask />
    }

    return (
        <Provider
            config={config}
            userInfo={userInfo}
            offlineInterface={loginApp ? null : offlineInterface}
            plugin={plugin}
            parentAlertsAdd={parentAlertsAdd}
            showAlertsInPlugin={showAlertsInPlugin}
        >
            {children}
        </Provider>
    )
}

ServerVersionProvider.propTypes = {
    appName: PropTypes.string.isRequired,
    appUrlSlug: PropTypes.string.isRequired,
    appVersion: PropTypes.string.isRequired,
    apiVersion: PropTypes.number,
    children: PropTypes.element,
    loginApp: PropTypes.bool,
    parentAlertsAdd: PropTypes.func,
    plugin: PropTypes.bool,
    pwaEnabled: PropTypes.bool,
    showAlertsInPlugin: PropTypes.bool,
    url: PropTypes.string,
}
