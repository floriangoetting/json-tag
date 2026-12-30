const Object = require( 'Object' );
const injectScript = require( 'injectScript' );
const callInWindow = require( 'callInWindow' );
const makeTableMap = require( 'makeTableMap' );
const encodeUri = require( 'encodeUri' );
const logToConsole = require( 'logToConsole' );
const getTimestampMillis = require('getTimestampMillis');
const makeNumber = require('makeNumber');

// Oldest library version that works with all features of this template.
const requiredLibraryVersion = '2.1.0';

const getGlobalConfiguration = () => {
  if ( data.globalConfig === 'select' ) return {};
  if ( data.globalConfig.type === 'jsontag' ) return data.globalConfig;
  return false;
};

const globalConfig = getGlobalConfiguration();

const buildPayload = () => {
   let eventData = {};
   // global payload data
   if ( typeof globalConfig.globalPayloadData !== 'undefined' ) {
      eventData = makeTableMap( globalConfig.globalPayloadData, 'payloadKey', 'payloadValue' );
   }

   // event payload data
   if ( typeof data.payloadData !== 'undefined' ) {
      const eventSpecificData = makeTableMap( data.payloadData, 'payloadKey', 'payloadValue' );
      // if no global payload data is present, no loop is necessary
      if ( Object.keys( eventData ).length === 0 ) {
         eventData = eventSpecificData;
      } else {
         Object.keys( eventSpecificData ).forEach( function ( key ) {
            eventData[key] = eventSpecificData[key];
         } );
      }
   }

   // set event name and event type
   eventData.event_name = data.eventName;
   eventData.event_type = data.eventType === 'custom' ? data.customEventType : data.eventType;

   // add timestamp
   if ( globalConfig && globalConfig.addTimestamp && globalConfig.timestampEventKey) eventData[globalConfig.timestampEventKey] = getTimestampMillis();

   return eventData;
};

const isOlderVersion = (version, requiredVersion) => {
   const versionParts = version.split('.');
   const requiredParts = requiredVersion.split('.');
   for (let i = 0; i < requiredParts.length; i++) {
      const difference = makeNumber(versionParts[i]) - makeNumber(requiredParts[i]);
      if (difference !== 0) return difference < 0;
   }
   return false;
};

const sendRequest = () => {
   const url = encodeUri( globalConfig.endpointHostname + globalConfig.endpointPath );
   const payload = buildPayload();
   const dataLayerOptions = {
      'dataLayerName'     : globalConfig.dataLayerName,
      'dataLayerEventName': globalConfig.dataLayerEventName
   };
   const batchOptions = {
      'enabled': globalConfig.enableEventBatching,
      'delay': globalConfig.eventBatchingDelay,
      'maxSize': globalConfig.eventBatchingMaxSize,
      'maxRetries': globalConfig.eventBatchingMaxRetries
   };

   const requestOptions = {
      headers: globalConfig.requestHeaders || [],
      credentials: globalConfig.requestCredentials || 'include',
      addKeepaliveHeader: globalConfig.addKeepaliveHeader !== false && globalConfig.addKeepaliveHeader !== 'false'
   };

   const jsonTagSendData = callInWindow(
      'jsonTagSendData',
      url,
      payload,
      globalConfig.enableGzip === 'false' ? false : globalConfig.enableGzip,
      globalConfig.pushResponseInDataLayer ? dataLayerOptions : false,
      data.eventSendingMethod,
      globalConfig.cleanPayload,
      globalConfig.addCommonData,
      globalConfig.xGtmServerPreviewToken,
      globalConfig.enableBase64Fallback,
      batchOptions,
      requestOptions
   );

   if(jsonTagSendData){
      // Libraries before 2.1.0 return true instead of their version.
      if (jsonTagSendData === true || isOlderVersion(jsonTagSendData, requiredLibraryVersion)) {
         logToConsole('[JSON Tag] Your JSON Tag Library is outdated. Please update it to version ' + requiredLibraryVersion + ' or newer.');
      }
      data.gtmOnSuccess();
   } else {
      logToConsole('[JSON Tag] The JSON Tag could not be fired. Please make sure to Load the Tag Library and to use the most recent version.');
      data.gtmOnFailure();
   }
};

// main execution
// cancel execution if data collection is not enabled
const enableDataCollection = globalConfig.enableDataCollection === 'false' ? false : globalConfig.enableDataCollection;
if ( typeof globalConfig.enableDataCollection !== 'undefined' && !enableDataCollection) {
   return data.gtmOnSuccess();
}

let libraryUrl = null;
// inject JSON Tag Library if Library Host is set to jsDelivr or Self-hosted
if ( globalConfig.libraryHost === 'jsDelivr' ) {
   libraryUrl = encodeUri( 'https://cdn.jsdelivr.net/gh/floriangoetting/json-tag@' + globalConfig.libraryVersion + '/dist/jsonTagSendData-min.js' );
} else if ( globalConfig.libraryHost === 'selfHosted' ) {
   libraryUrl = encodeUri( globalConfig.libraryUrl );
}

if ( libraryUrl !== null ) {
   injectScript( libraryUrl, sendRequest, data.gtmOnFailure, 'jsonTagLibrary' );
} else {
   // if hosting is set to none, just send the request without any script injections
   sendRequest();
}