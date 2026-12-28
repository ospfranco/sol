import './src/testing/install' // Fork: the e2e test bridge; inert outside the E2E build
import {AppRegistry} from 'react-native'
import {name as appName} from './app.json'
import {App} from './src/app'

AppRegistry.registerComponent(appName, () => App)
