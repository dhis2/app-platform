import AppAdapter from '@dhis2/app-adapter'
import { Layer, layers, CenteredContent, CircularLoader } from '@dhis2/ui'
import postRobot from 'post-robot'
import PropTypes from 'prop-types'
import React, { useCallback, useEffect, useRef, useState } from 'react'

const PluginResizeInner = ({
    D2App,
    config,
    propsFromParent,
    resizePluginHeight,
    resizePluginWidth,
    clientWidth,
}) => {
    const resizeDivRef = useRef()

    useEffect(() => {
        if (resizeDivRef?.current) {
            const resizeDiv = resizeDivRef.current
            const resizeObserver = new ResizeObserver(() => {
                if (resizePluginHeight) {
                    // offsetHeight takes into account possible scrollbar size
                    resizePluginHeight(resizeDiv.offsetHeight)
                }
                if (resizePluginWidth) {
                    resizePluginWidth(resizeDiv.scrollWidth)
                }
            })

            resizeObserver.observe(resizeDiv)

            return () => {
                resizeObserver.unobserve(resizeDiv)
                resizeObserver.disconnect()
            }
        }
    }, [resizePluginHeight, resizePluginWidth])

    // For the width to be content-driven, the clientWidth needs to be specified
    // so that width is not just 'auto'. Then, when content resizes, it will
    // actually trigger the resize observer, updating the parent's iframe size
    return (
        <div id="resizeDiv" ref={resizeDivRef} style={{ width: clientWidth }}>
            <D2App
                config={config}
                resizePluginWidth={resizePluginWidth}
                {...propsFromParent}
            />
        </div>
    )
}

PluginResizeInner.propTypes = {
    D2App: PropTypes.object,
    clientWidth: PropTypes.string,
    config: PropTypes.object,
    propsFromParent: PropTypes.object,
    resizePluginHeight: PropTypes.func,
    resizePluginWidth: PropTypes.func,
}

const PluginInner = ({
    D2App,
    config,
    propsFromParent,
    resizePluginHeight,
    resizePluginWidth,
    clientWidth,
}) => {
    // If a resize function isn't defined, that value is container-driven and
    // doesn't need resizing.
    // If neither are defined, then don't need the ResizeInner
    if (!resizePluginHeight && !resizePluginWidth) {
        return <D2App config={config} {...propsFromParent} />
    }
    return (
        <PluginResizeInner
            D2App={D2App}
            config={config}
            propsFromParent={propsFromParent}
            resizePluginHeight={resizePluginHeight}
            resizePluginWidth={resizePluginWidth}
            clientWidth={clientWidth}
        />
    )
}

PluginInner.propTypes = {
    D2App: PropTypes.object,
    clientWidth: PropTypes.string,
    config: PropTypes.object,
    propsFromParent: PropTypes.object,
    resizePluginHeight: PropTypes.func,
    resizePluginWidth: PropTypes.func,
}

export const PluginLoader = ({ config, requiredProps, D2App }) => {
    const [propsFromParent, setPropsFromParent] = useState({})
    const [propsThatAreMissing, setPropsThatAreMissing] = useState([])
    // post-robot creates a new proxy for alertsAdd on every message from the
    // host. Keep the latest one in a ref, and pass AppAdapter one function
    // that calls it and never changes, so that useAlert's `show` doesn't
    // change identity inside plugins
    const alertsAddRef = useRef()
    const parentAlertsAdd = useCallback(
        (alert, alertRef) => alertsAddRef.current?.(alert, alertRef),
        []
    )
    const [showAlertsInPlugin, setShowAlertsInPlugin] = useState(false)
    const [onPluginError, setOnPluginError] = useState(() => () => {})
    const [clearPluginError, setClearPluginError] = useState(() => () => {})
    // These two can be populated with callbacks from the parent. They can be
    // called with a new value for the respective dimension, which will be set
    // on the iframe element to resize the plugin
    const [resizePluginHeight, setResizePluginHeight] = useState(null)
    const [resizePluginWidth, setResizePluginWidth] = useState(null)
    // This value will be used as the 'width' property of the div wrapping the
    // app inside the plugin. Gets set by a prop from the parent.
    // See the Plugin docs or the PluginResizeInner component for more info
    const [clientWidth, setClientWidth] = useState(null)

    const receivePropsFromParent = useCallback(
        (event) => {
            const { data: receivedProps } = event
            const {
                setInErrorState,
                setCommunicationReceived,
                alertsAdd,
                showAlertsInPlugin,
                setPluginHeight,
                setPluginWidth,
                onError,
                clientWidth: clientWidthFromParent,
                ...explicitlyPassedProps
            } = receivedProps

            setPropsFromParent(explicitlyPassedProps)

            // check for required props. A prop counts as missing only when the
            // host did not pass it: falsy values such as `false`, `0` and ''
            // are valid values for a required prop (for example a boolean
            // `formSubmitted: false`)
            const missingProps = requiredProps?.filter(
                (prop) => explicitlyPassedProps[prop] === undefined
            )

            // if there are missing props, set to state to throw error
            if (missingProps && missingProps.length > 0) {
                console.error(`These props are missing: ${missingProps.join()}`)
                setPropsThatAreMissing(missingProps)
            }

            if (setInErrorState) {
                if (onError) {
                    setOnPluginError(() => (error) => {
                        onError(error)
                    })
                }
            }

            // when users clears error, set communicationReceived=false to retrigger communication
            if (setCommunicationReceived) {
                setClearPluginError(() => () => {
                    setCommunicationReceived(false)
                })
            }

            if (alertsAdd) {
                alertsAddRef.current = alertsAdd
            }

            if (showAlertsInPlugin) {
                setShowAlertsInPlugin(Boolean(showAlertsInPlugin))
            }

            // if these resize callbacks are defined, then that dimension isn't
            // fixed or container-driven; add them to the props list here.
            // It will be called by a resize observer in ResizePluginInner
            if (setPluginHeight) {
                setResizePluginHeight(() => (height) => setPluginHeight(height))
            }
            // same as height
            if (setPluginWidth) {
                setResizePluginWidth(() => (width) => {
                    setPluginWidth(width)
                })
            }

            if (clientWidthFromParent) {
                setClientWidth(clientWidthFromParent)
            }
        },
        [
            requiredProps,
            setOnPluginError,
            setClearPluginError,
            setShowAlertsInPlugin,
            setResizePluginHeight,
            setResizePluginWidth,
            setClientWidth,
        ]
    )

    useEffect(() => {
        // make first request for props to communicate that iframe is ready
        postRobot
            .send(window.parent, 'getPropsFromParent')
            .then(receivePropsFromParent)
            .catch((err) => {
                console.error(err)
            })
    }, [receivePropsFromParent])

    useEffect(() => {
        // set up listener to listen for subsequent sends from parent window
        const listener = postRobot.on(
            'updated',
            { window: window.parent },
            (event) => {
                receivePropsFromParent(event)
            }
        )

        return () => listener.cancel()
    }, [receivePropsFromParent])

    // throw error if props are missing
    useEffect(() => {
        if (propsThatAreMissing.length > 0) {
            throw new Error(
                `These props are missing: ${propsThatAreMissing.join()}`
            )
        }
    }, [propsThatAreMissing])

    return (
        <AppAdapter
            parentAlertsAdd={parentAlertsAdd}
            showAlertsInPlugin={showAlertsInPlugin}
            onPluginError={onPluginError}
            clearPluginError={clearPluginError}
            {...config}
        >
            <React.Suspense
                fallback={
                    <Layer level={layers.alert}>
                        <CenteredContent>
                            <CircularLoader />
                        </CenteredContent>
                    </Layer>
                }
            >
                <PluginInner
                    D2App={D2App}
                    config={config}
                    propsFromParent={propsFromParent}
                    resizePluginHeight={resizePluginHeight}
                    resizePluginWidth={resizePluginWidth}
                    clientWidth={clientWidth}
                />
            </React.Suspense>
        </AppAdapter>
    )
}

PluginLoader.propTypes = {
    D2App: PropTypes.object,
    config: PropTypes.object,
    requiredProps: PropTypes.array,
}
