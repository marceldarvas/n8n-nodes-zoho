import type {
    IExecuteFunctions,
    IHookFunctions,
    IDataObject,
    ILoadOptionsFunctions,
    JsonObject,
    IHttpRequestMethods,
    IRequestOptions,
} from 'n8n-workflow';
import {NodeApiError, NodeOperationError} from 'n8n-workflow';

import type {
    ZohoApiErrorData,
    BiginApiVersion,
    BiginRawResponse,
} from './types';

/**
 * Interface for objects with n8n logger support
 */
interface WithLogger {
    logger: {
        log: (level: string, message: string, meta?: unknown) => void;
        warn: (message: string, meta?: unknown) => void;
    };
}

/**
 * Type guard to check if context has a logger property
 */
function hasLogger(context: unknown): context is WithLogger {
    if (typeof context !== 'object' || context === null || !('logger' in context)) {
        return false;
    }

    const contextWithLogger = context as { logger?: unknown };
    const logger = contextWithLogger.logger;

    if (typeof logger !== 'object' || logger === null) {
        return false;
    }

    const loggerObj = logger as Record<string, unknown>;
    return (
        'log' in loggerObj &&
        'warn' in loggerObj &&
        typeof loggerObj.log === 'function' &&
        typeof loggerObj.warn === 'function'
    );
}

/**
 * Message for one failed record in a Zoho `data: [...]` reply. Names the
 * field from `details.api_name` when Zoho gives one (e.g. MANDATORY_NOT_FOUND).
 */
export function zohoRecordErrorMessage(record: ZohoApiErrorData): string {
    const message = record.message || 'API returned error status';
    const details = record.details;
    const field = typeof details === 'object' && details !== null ? details.api_name : undefined;
    return field ? `${message}: ${field}` : message;
}

/**
 * Check Zoho API response for error status and throw appropriate error
 * @param responseData - The API response data to check
 * @throws {NodeOperationError} When the response contains an error status
 */
export function throwOnErrorStatus(
    this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
    responseData: {
        code?: number;
        message?: string;
        data?: ZohoApiErrorData[];
    },
): void {
    // Check for top-level error codes (non-zero code indicates error)
    if (responseData?.code && responseData.code !== 0) {
        throw new NodeOperationError(
            this.getNode(),
            `Zoho API error (code ${responseData.code}): ${responseData.message || 'Unknown error'}`,
        );
    }

    // Check for data-level errors (array format)
    if (responseData?.data?.[0]?.status === 'error') {
        throw new NodeOperationError(
            this.getNode(),
            zohoRecordErrorMessage(responseData.data[0]),
        );
    }
}

/**
 * Map Zoho OAuth2 token URL to the appropriate Subscriptions API base URL.
 * Supports all Zoho regions: US, EU, AU, IN, CN.
 *
 * @param accessTokenUrl - The OAuth2 token URL from credentials
 * @returns The corresponding Subscriptions API base URL
 */
export function getSubscriptionsBaseUrl(accessTokenUrl: string): string {
    const urlMap: { [key: string]: string } = {
        'https://accounts.zoho.com/oauth/v2/token': 'https://www.zohoapis.com/billing/v1',
        'https://accounts.zoho.eu/oauth/v2/token': 'https://www.zohoapis.eu/billing/v1',
        'https://accounts.zoho.com.au/oauth/v2/token': 'https://www.zohoapis.com.au/billing/v1',
        'https://accounts.zoho.in/oauth/v2/token': 'https://www.zohoapis.in/billing/v1',
        'https://accounts.zoho.com.cn/oauth/v2/token': 'https://www.zohoapis.com.cn/billing/v1',
    };

    return urlMap[accessTokenUrl] || urlMap['https://accounts.zoho.com/oauth/v2/token'];
}

/**
 * Map Zoho OAuth2 token URL to the appropriate Bigin API base URL.
 * Supports all Zoho regions: US, EU, AU, IN, CN.
 *
 * @param accessTokenUrl - The OAuth2 token URL from credentials
 * @returns The corresponding Bigin API base URL
 */
export function getBiginBaseUrl(accessTokenUrl: string): string {
    const urlMap: { [key: string]: string } = {
        'https://accounts.zoho.com/oauth/v2/token': 'https://www.zohoapis.com/bigin/v1',
        'https://accounts.zoho.eu/oauth/v2/token': 'https://www.zohoapis.eu/bigin/v1',
        'https://accounts.zoho.com.au/oauth/v2/token': 'https://www.zohoapis.com.au/bigin/v1',
        'https://accounts.zoho.in/oauth/v2/token': 'https://www.zohoapis.in/bigin/v1',
        'https://accounts.zoho.com.cn/oauth/v2/token': 'https://www.zohoapis.com.cn/bigin/v1',
    };

    return urlMap[accessTokenUrl] || urlMap['https://accounts.zoho.com/oauth/v2/token'];
}

/**
 * Map Zoho OAuth2 token URL to the Zoho Mail host for the same data centre.
 * Mail and Tasks endpoints are paths under this host (e.g. `/api/tasks/me`).
 * Supports all Zoho regions: US, EU, AU, IN, CN.
 *
 * @param accessTokenUrl - The OAuth2 token URL from credentials
 * @returns The corresponding Zoho Mail host
 */
export function getMailBaseUrl(accessTokenUrl: string): string {
    const urlMap: { [key: string]: string } = {
        'https://accounts.zoho.com/oauth/v2/token': 'https://mail.zoho.com',
        'https://accounts.zoho.eu/oauth/v2/token': 'https://mail.zoho.eu',
        'https://accounts.zoho.com.au/oauth/v2/token': 'https://mail.zoho.com.au',
        'https://accounts.zoho.in/oauth/v2/token': 'https://mail.zoho.in',
        'https://accounts.zoho.com.cn/oauth/v2/token': 'https://mail.zoho.com.cn',
    };

    return urlMap[accessTokenUrl] || urlMap['https://accounts.zoho.com/oauth/v2/token'];
}

/**
 * Bigin deal/pipeline module API name for the version this package calls.
 *
 * getBiginBaseUrl() targets Bigin API v1 (`/bigin/v1`). In v1 the deals module
 * is `Deals`. The name `Pipelines` is only valid on Bigin API v2 and returns
 * INVALID_URL_PATTERN (404) against v1.
 *
 * @see https://www.bigin.com/developer/docs/apis/insert-records.html
 * @see https://www.bigin.com/developer/docs/apis/v2/api-changelog.html
 */
export const BIGIN_DEAL_MODULE = 'Deals';

/**
 * Map a UI or v2-style module API name to the v1 module API name.
 * Leaves all other module names unchanged.
 */
export function biginModuleApiName(moduleName: string): string {
    return moduleName === 'Pipelines' ? BIGIN_DEAL_MODULE : moduleName;
}


/**
 * Make an authenticated JSON API request to Zoho APIs (Mail, Tasks).
 * @param method - HTTP method (GET, POST, PUT, DELETE, etc.)
 * @param baseURL - Base URL for the API endpoint
 * @param uri - URI path for the specific endpoint
 * @param body - Request body, sent as JSON when non-empty
 * @param qs - Query string parameters
 * @returns Promise resolving to the API response data
 * @throws {NodeApiError} When the API request fails
 */
export async function zohoApiRequest(
    this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
    method: IHttpRequestMethods,
    baseURL: string,
    uri: string,
    body: IDataObject = {},
    qs: IDataObject = {},
): Promise<IDataObject> {
    const options: IRequestOptions = {
        method,
        baseURL,
        uri,
        json: true,
    };
    if (Object.keys(qs).length) {
        options.qs = qs;
    }
    if (body && Object.keys(body).length) {
        options.body = body;
    }
    try {
        const responseData = await this.helpers.requestOAuth2.call(this, 'zohoApi', options);
        throwOnErrorStatus.call(this, responseData as IDataObject);
        return responseData;
    } catch (error) {
        const args = (error).cause?.data
            ? {
                message: (error).cause.data.message || 'The Zoho API returned an error.',
                description: JSON.stringify((error).cause.data, null, 2),
            }
            : undefined;
        throw new NodeApiError(this.getNode(), error as JsonObject, args);
    }
}

/**
 * Make an authenticated API request to Zoho Sheet API v2.
 * Sheet expects every parameter (including `method`) as a form-urlencoded body,
 * and callers parse the raw response text themselves.
 * @param method - HTTP method (Sheet API v2 uses POST)
 * @param baseURL - Base URL for the Sheet API
 * @param uri - URI path for the specific endpoint
 * @param form - Parameters sent as the form body
 * @returns Promise resolving to the raw response text
 * @throws {NodeApiError} When the API request fails
 * @see https://www.zoho.com/sheet/help/api/v2/
 */
export async function zohoSheetsApiRequest(
    this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
    method: IHttpRequestMethods,
    baseURL: string,
    uri: string,
    form: IDataObject,
) {
    const options: IRequestOptions = {
        method,
        baseURL,
        uri,
        form,
    };
    try {
        return await this.helpers.requestOAuth2.call(this, 'zohoApi', options);
    } catch (error) {
        const args = (error).cause?.data
            ? {
                message: (error).cause.data.message || 'The Zoho Sheet API returned an error.',
                description: JSON.stringify((error).cause.data, null, 2),
            }
            : undefined;
        throw new NodeApiError(this.getNode(), error as JsonObject, args);
    }
}

/**
 * Make an authenticated API request to Zoho Subscriptions (Billing) API.
 * Automatically includes the organization ID header required by the Subscriptions API.
 * @param method - HTTP method (GET, POST, PUT, DELETE, etc.)
 * @param uri - Full URI for the API endpoint (including base URL)
 * @param body - Request body data
 * @param qs - Query string parameters
 * @param organizationId - Zoho Subscriptions organization ID (required header)
 * @returns Promise resolving to the API response data
 * @throws {NodeApiError} When the API request fails
 * @see https://www.zoho.com/subscriptions/api/v1/
 */
export async function zohoSubscriptionsApiRequest(
    this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
    method: IHttpRequestMethods,
    uri: string,
    body: IDataObject = {},
    qs: IDataObject = {},
    organizationId: string,
): Promise<IDataObject> {
    const options: IRequestOptions = {
        method,
        uri,
        headers: {
            'X-com-zoho-subscriptions-organizationid': organizationId,
        },
        json: true,
    };
    if (Object.keys(qs).length) {
        options.qs = qs;
    }
    if (Object.keys(body).length) {
        options.body = body;
    }
    try {
        const responseData = await this.helpers.requestOAuth2.call(this, 'zohoApi', options);
        throwOnErrorStatus.call(this, responseData);
        return responseData;
    } catch (error) {
        throw new NodeApiError(this.getNode(), error as JsonObject);
    }
}

/**
 * Make an authenticated API request to Zoho Subscriptions and automatically paginate through all results.
 */
export async function zohoSubscriptionsApiRequestAllItems(
    this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
    method: IHttpRequestMethods,
    endpoint: string,
    body: IDataObject = {},
    qs: IDataObject = {},
    organizationId: string,
    dataKey: string = 'data',
): Promise<any> {
    const returnData: IDataObject[] = [];

    let responseData;
    qs.page = 1;
    qs.per_page = qs.per_page || 200;

    do {
        responseData = await zohoSubscriptionsApiRequest.call(
            this,
            method,
            endpoint,
            body,
            qs,
            organizationId,
        );

        if (responseData[dataKey]) {
            returnData.push(...responseData[dataKey]);
        }

        qs.page = (qs.page as number) + 1;
    } while (
        responseData.page_context &&
        responseData.page_context.has_more_page === true
    );

    return returnData;
}

/**
 * Make an authenticated API request to Zoho Calendar API.
 */
export async function zohoCalendarApiRequest(
    this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
    method: IHttpRequestMethods,
    endpoint: string,
    body: IDataObject = {},
    qs: IDataObject = {},
) {
    // Zoho Calendar API base URL
    const baseUrl = 'https://calendar.zoho.com/api/v1';

    const options: IRequestOptions = {
        method,
        url: `${baseUrl}${endpoint}`,
        headers: {
            'Content-Type': 'application/json',
        },
        json: true,
    };

    if (Object.keys(qs).length) {
        options.qs = qs;
    }

    if (Object.keys(body).length) {
        options.body = body;
    }

    try {
        const responseData = await this.helpers.requestOAuth2.call(this, 'zohoApi', options);
        return responseData;
    } catch (error) {
        const errorData = (error as any).cause?.data;
        const args = errorData
            ? {
                message: errorData.message || 'The Zoho Calendar API returned an error.',
                description: JSON.stringify(errorData, null, 2),
            }
            : undefined;
        throw new NodeApiError(this.getNode(), error as JsonObject, args);
    }
}

/**
 * Make an authenticated API request to Zoho Bigin CRM API.
 * Bigin API follows the CRM v2 API structure with JSON request/response format.
 *
 * @param method - HTTP method (GET, POST, PUT, DELETE, etc.)
 * @param endpoint - API endpoint path (e.g., '/Pipelines', '/Contacts/{id}')
 * @param body - Request body data
 * @param qs - Query string parameters
 * @param headers - Additional headers to include in the request
 * @param additionalOptions - Additional request options (formData, encoding, json, etc.)
 * @returns Promise resolving to the API response data
 * @throws {NodeApiError} When the API request fails
 * @see https://www.zoho.com/bigin/developer/docs/api/v1/
 */
/**
 * Interface for operation metrics tracking
 */
export interface OperationMetrics {
    operation: string;
    endpoint: string;
    method: string;
    duration: number;
    success: boolean;
    retryCount: number;
    recordCount?: number;
    timestamp: Date;
}

/**
 * Log operation metrics for monitoring and debugging
 * 
 * @param context - n8n execution context (optional). When undefined, falls back to console.log for logging.
 * @param metrics - Operation metrics to log
 * 
 * **Logging Behavior:**
 * - If context has a logger, uses n8n's built-in logging system
 * - Otherwise, falls back to console.log for compatibility
 * - Only logs when duration > 1000ms, operation failed, or retries occurred
 */
function logMetrics(
    context: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions | undefined,
    metrics: OperationMetrics,
): void {
    // Only log if duration is significant or if operation failed
    if (metrics.duration > 1000 || !metrics.success || metrics.retryCount > 0) {
        const logMessage = {
            level: metrics.success ? 'info' : 'error',
            message: 'Bigin API operation',
            ...metrics,
        };

        // Use n8n's logger if available, otherwise fall back to console
        if (hasLogger(context)) {
            context.logger.log(logMessage.level, logMessage.message, logMessage);
        } else {
            console.log(JSON.stringify(logMessage));
        }
    }
}

/**
 * Execute an HTTP request with automatic retry logic for rate limiting and transient errors.
 * Implements exponential backoff strategy for retries.
 *
 * @param context - n8n execution context
 * @param options - HTTP request options
 * @param maxRetries - Maximum number of retry attempts (default: 3)
 * @returns Promise resolving to the response data
 * @throws {NodeApiError} When all retry attempts are exhausted
 */
async function executeWithRetry(
    context: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
    options: IRequestOptions,
    maxRetries = 3,
): Promise<any> {
    let lastError: any;
    let retryCount = 0;
    const startTime = Date.now();

    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            const responseData = await context.helpers.requestOAuth2.call(context, 'zohoApi', options);

            // Log successful operation metrics
            logMetrics(context, {
                operation: 'api_request',
                endpoint: options.url || '',
                method: options.method || 'GET',
                duration: Date.now() - startTime,
                success: true,
                retryCount,
                timestamp: new Date(),
            });

            return responseData;
        } catch (error: any) {
            lastError = error;
            retryCount = attempt + 1;

            // Check if we should retry based on error type
            const statusCode = error.statusCode || error.response?.statusCode;

            // Don't retry on client errors (4xx), except for 429 (rate limit)
            if (statusCode >= 400 && statusCode < 500 && statusCode !== 429) {
                throw error;
            }

            // Don't retry on the last attempt
            if (attempt === maxRetries - 1) {
                break;
            }

            // Calculate backoff delay
            let backoffDelay: number;

            if (statusCode === 429) {
                // For rate limiting, use Retry-After header if available
                const retryAfter = error.response?.headers?.['retry-after'];
                backoffDelay = retryAfter ? parseInt(retryAfter, 10) * 1000 : (attempt + 1) * 2000;
            } else {
                // For other errors, use exponential backoff: 1s, 2s, 4s
                backoffDelay = Math.pow(2, attempt) * 1000;
            }

            // Log retry attempt
            const retryLogMessage = {
                level: 'warn',
                message: 'Retrying Bigin API request',
                endpoint: options.url,
                attempt: attempt + 1,
                maxRetries,
                backoffDelay,
                statusCode,
            };

            // Use n8n's logger if available, otherwise fall back to console
            if (hasLogger(context)) {
                context.logger.warn(retryLogMessage.message, retryLogMessage);
            } else {
                console.warn(JSON.stringify(retryLogMessage));
            }

            // Wait before retrying
            await new Promise(resolve => setTimeout(resolve, backoffDelay));
        }
    }

    // Log failed operation metrics
    logMetrics(context, {
        operation: 'api_request',
        endpoint: options.url || '',
        method: options.method || 'GET',
        duration: Date.now() - startTime,
        success: false,
        retryCount,
        timestamp: new Date(),
    });

    // All retries exhausted, throw the last error
    throw lastError;
}

/**
 * Make an authenticated API request to Zoho Bigin CRM API with retry logic and performance monitoring.
 * Bigin API follows the CRM v2 API structure with JSON request/response format.
 *
 * **Performance Features:**
 * - Automatic retry on rate limiting (HTTP 429) with exponential backoff
 * - Retry on transient server errors (5xx) with exponential backoff
 * - Operation metrics logging for monitoring and debugging
 * - Respects Retry-After headers for rate limiting
 *
 * @param method - HTTP method (GET, POST, PUT, DELETE, etc.)
 * @param endpoint - API endpoint path (e.g., '/Pipelines', '/Contacts/{id}')
 * @param body - Request body data
 * @param qs - Query string parameters
 * @param headers - Additional headers to include in the request
 * @param additionalOptions - Additional request options (formData, encoding, json, etc.)
 * @returns Promise resolving to the API response data
 * @throws {NodeApiError} When the API request fails after all retries
 * @see https://www.zoho.com/bigin/developer/docs/api/v1/
 */
export async function zohoBiginApiRequest(
    this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
    method: IHttpRequestMethods,
    endpoint: string,
    body: IDataObject = {},
    qs: IDataObject = {},
    headers?: IDataObject,
    additionalOptions?: IDataObject,
): Promise<any> {
    const credentials = await this.getCredentials('zohoApi');
    const baseUrl = getBiginBaseUrl(credentials.accessTokenUrl as string);

    const options: IRequestOptions = {
        method,
        url: `${baseUrl}${endpoint}`,
        headers: {
            ...(headers || {}),
        },
        json: true,
    };

    // Handle file uploads with formData
    if (additionalOptions?.formData) {
        options.formData = additionalOptions.formData as IDataObject;
        // Remove Content-Type header for multipart/form-data (auto-set by request library)
        delete options.headers!['Content-Type'];
    } else {
        // Standard JSON content type for non-file operations
        options.headers!['Content-Type'] = 'application/json';
        if (Object.keys(body).length) {
            options.body = body;
        }
    }

    if (Object.keys(qs).length) {
        options.qs = qs;
    }

    // Handle binary downloads
    if (additionalOptions?.encoding === null) {
        options.encoding = null;
    }
    if (additionalOptions?.json === false) {
        options.json = false;
    }

    try {
        // Use retry logic for all requests
        let responseData = await executeWithRetry(this, options);

        // GET list/get/search can return 204 or an empty body (requestOAuth2 then
        // yields undefined). Callers do response.data and would crash without this.
        if (additionalOptions?.json !== false && (responseData === undefined || responseData === null || responseData === '')) {
            responseData = { data: [] };
        }

        // Don't check error status for binary downloads
        if (additionalOptions?.json !== false) {
            throwOnErrorStatus.call(this, responseData as IDataObject);
        }

        return responseData;
    } catch (error) {
        // n8n's request helper puts a 4xx JSON body on `.error`; keep `cause.data` for other callers.
        const err = error as any;
        const errorData = err.cause?.data ?? (err.error && typeof err.error === 'object' ? err.error : undefined);
        const args = errorData
            ? {
                message:
                    errorData.message ||
                    (errorData.data?.[0] ? zohoRecordErrorMessage(errorData.data[0]) : 'The Zoho Bigin API returned an error.'),
                description: JSON.stringify(errorData, null, 2),
            }
            : undefined;
        throw new NodeApiError(this.getNode(), error as JsonObject, args);
    }
}

/**
 * Bigin API base URL for an explicit API version (`v1` or `v2`).
 * getBiginBaseUrl() returns v1; this is used by the tag operations, whose
 * documented endpoints are on v2.
 *
 * @param accessTokenUrl - The OAuth2 token URL from credentials
 * @param version - Bigin API version
 */
export function getBiginBaseUrlForVersion(accessTokenUrl: string, version: BiginApiVersion): string {
    return getBiginBaseUrl(accessTokenUrl).replace(/\/bigin\/v1$/, `/bigin/${version}`);
}

/**
 * Single-attempt Bigin request that does not throw on HTTP error statuses
 * that carry a JSON body, and performs no retry and no `status: error` check.
 *
 * Used where the caller must see Bigin's per-record `code`/`message` (tag
 * add/remove) or tell "record not found" apart from other errors. Errors with
 * no status code (network failure) and 429/5xx responses are thrown as
 * NodeApiError; callers must not retry them automatically.
 *
 * @param baseUrl - Full API base URL, e.g. https://www.zohoapis.eu/bigin/v2
 * @param sendEmptyBody - Send `{}` as the JSON body when `body` is empty (v2
 *   remove_tags rejects a body-less POST with INVALID_DATA "body")
 */
export async function zohoBiginRawRequest(
    this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
    method: IHttpRequestMethods,
    baseUrl: string,
    endpoint: string,
    body: IDataObject = {},
    qs: IDataObject = {},
    sendEmptyBody = false,
): Promise<BiginRawResponse> {
    const options: IRequestOptions = {
        method,
        url: `${baseUrl}${endpoint}`,
        headers: { 'Content-Type': 'application/json' },
        json: true,
        resolveWithFullResponse: true,
    };
    if (Object.keys(body).length || sendEmptyBody) {
        options.body = body;
    }
    if (Object.keys(qs).length) {
        options.qs = qs;
    }

    try {
        const response = await this.helpers.requestOAuth2.call(this, 'zohoApi', options);
        // With resolveWithFullResponse the helper yields { statusCode, headers, body }.
        const statusCode = Number(response?.statusCode ?? 200);
        const parsed = response && typeof response === 'object' && 'statusCode' in response ? response.body : response;
        return { statusCode, body: parsed === '' ? undefined : parsed };
    } catch (error) {
        const err = error as any;
        const statusCode = Number(err.statusCode ?? err.httpCode ?? err.response?.statusCode ?? err.response?.status);
        let errBody = err.response?.body ?? err.cause?.data ?? err.cause?.response?.data ?? err.error;
        if (typeof errBody === 'string') {
            try {
                errBody = JSON.parse(errBody);
            } catch {
                errBody = undefined;
            }
        }
        const retriable = statusCode === 429 || statusCode >= 500;
        if (!statusCode || retriable || errBody === undefined || errBody === null || typeof errBody !== 'object') {
            throw new NodeApiError(this.getNode(), err as JsonObject);
        }
        return { statusCode, body: errBody };
    }
}
