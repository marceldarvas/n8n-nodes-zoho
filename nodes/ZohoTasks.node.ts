import type {
   IExecuteFunctions,
   IDataObject,
   INodeExecutionData,
   INodeType,
   INodeTypeDescription,
} from 'n8n-workflow';

import { NodeConnectionTypes } from 'n8n-workflow';

import { getMailBaseUrl, zohoApiRequest } from './GenericFunctions';

export class ZohoTasks implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Zoho Tasks',
		name: 'zohoTasks',
		icon: 'file:zoho.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Consume Zoho Tasks API',
		defaults: {
			name: 'Zoho Tasks',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'zohoApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Add Group Task', value: 'addGroupTask' },
					{ name: 'Add Personal Task', value: 'addPersonalTask' },
					{ name: 'Add Project', value: 'addProject' },
					{ name: 'Get All Group Tasks', value: 'getGroupTasks' },
					{ name: 'Get All Personal Tasks', value: 'getPersonalTasks' },
					{ name: 'Get All Assigned Tasks', value: 'getAssignedTasks' },
					{ name: 'Get All Created Tasks', value: 'getCreatedTasks' },
					{ name: 'Get Group Task', value: 'getGroupTask' },
					{ name: 'Get Personal Task', value: 'getPersonalTask' },
					{ name: 'Get Group Subtasks', value: 'getGroupSubtasks' },
					{ name: 'Get Personal Subtasks', value: 'getPersonalSubtasks' },
					{ name: 'Get All Group Projects', value: 'getGroupProjects' },
					{ name: 'Get Project Tasks', value: 'getProjectTasks' },
					{ name: 'Get All Groups', value: 'getGroups' },
					{ name: 'Get Group Members', value: 'getGroupMembers' },
					{ name: 'Change Task Title', value: 'updateTaskTitle' },
					{ name: 'Change Task Description', value: 'updateTaskDescription' },
					{ name: 'Change Task Priority', value: 'updateTaskPriority' },
					{ name: 'Change Task Status', value: 'updateTaskStatus' },
					{ name: 'Change Task Project', value: 'updateTaskProject' },
					{ name: 'Change Task Assignee', value: 'updateTaskAssignee' },
					{ name: 'Set/Change Task Due Date', value: 'updateTaskDueDate' },
					{ name: 'Set/Change Task Reminder', value: 'updateTaskReminder' },
					{ name: 'Set/Change Task Reminder Based On Due Date', value: 'updateTaskReminderBasedOnDueDate' },
					{ name: 'Set/Change Recurring Task', value: 'updateRecurringTask' },
					{ name: 'Edit Project', value: 'editProject' },
					{ name: 'Delete Project', value: 'deleteProject' },
					{ name: 'Delete Group Task', value: 'deleteGroupTask' },
					{ name: 'Delete Personal Task', value: 'deletePersonalTask' },
				],
				default: 'addGroupTask',
			},
			{
				displayName: 'Group ID',
				name: 'groupId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: {
						operation: [
							'addGroupTask','addProject','getGroupTasks','getGroupSubtasks','getGroupTask','getGroupProjects',
							'getProjectTasks','updateTaskTitle','updateTaskDescription','updateTaskPriority','updateTaskStatus',
							'updateTaskProject','updateTaskAssignee','updateTaskDueDate','updateTaskReminder',
							'updateTaskReminderBasedOnDueDate','updateRecurringTask','editProject','deleteProject',
							'deleteGroupTask','getGroupMembers',
						],
					},
				},
				description: 'The Zoho group ID (zgid)',
			},
			{
				displayName: 'Task ID',
				name: 'taskId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: {
						operation: [
							'getGroupTask','getPersonalTask','getGroupSubtasks','getPersonalSubtasks',
							'updateTaskTitle','updateTaskDescription','updateTaskPriority','updateTaskStatus',
							'updateTaskProject','updateTaskAssignee','updateTaskDueDate','updateTaskReminder',
							'updateTaskReminderBasedOnDueDate','updateRecurringTask','deleteGroupTask',
							'deletePersonalTask',
						],
					},
				},
				description: 'The ID of the task',
			},
			{
				displayName: 'Project ID',
				name: 'projectId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: {
						operation: ['addProject','getProjectTasks','editProject','deleteProject'],
					},
				},
				description: 'The ID of the project',
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'string',
				default: '',
				displayOptions: {
					show: {
						operation: ['getGroupTasks','getPersonalTasks','getProjectTasks'],
					},
				},
				description: 'Status to filter tasks',
			},
			{
				displayName: 'JSON Data',
				name: 'jsonData',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: {
						operation: [
							'addGroupTask','addPersonalTask','addProject','updateTaskTitle','updateTaskDescription',
							'updateTaskPriority','updateTaskStatus','updateTaskProject','updateTaskAssignee',
							'updateTaskDueDate','updateTaskReminder','updateTaskReminderBasedOnDueDate',
							'updateRecurringTask','editProject',
						],
					},
				},
				description: 'Raw JSON string for the request body',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const operation = this.getNodeParameter('operation', 0) as string;
		const credentials = await this.getCredentials('zohoApi');
		const baseURL = getMailBaseUrl(credentials.accessTokenUrl as string);

		for (let i = 0; i < items.length; i++) {
			try {
				if (operation === 'addGroupTask') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const jsonData = this.getNodeParameter('jsonData', i) as string;
				const body = JSON.parse(jsonData) as IDataObject;
				const responseData = await zohoApiRequest.call(this, 'POST', baseURL, `/api/tasks/groups/${groupId}`, body);
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'addPersonalTask') {
				const jsonData = this.getNodeParameter('jsonData', i) as string;
				const body = JSON.parse(jsonData) as IDataObject;
				const responseData = await zohoApiRequest.call(this, 'POST', baseURL, '/api/tasks/me', body);
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'addProject') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const jsonData = this.getNodeParameter('jsonData', i) as string;
				const body = JSON.parse(jsonData) as IDataObject;
				const responseData = await zohoApiRequest.call(this, 'POST', baseURL, `/api/tasks/groups/${groupId}/projects`, body);
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getGroupTasks') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const status = this.getNodeParameter('status', i) as string;
				const qs: IDataObject = {};
				if (status) {
					qs.status = status;
				}
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, `/api/tasks/groups/${groupId}`, {}, qs);
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getPersonalTasks') {
				const status = this.getNodeParameter('status', i) as string;
				const qs: IDataObject = {};
				if (status) {
					qs.status = status;
				}
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, '/api/tasks/me', {}, qs);
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getAssignedTasks') {
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, '/api/tasks', {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getCreatedTasks') {
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, '/api/tasks', {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getGroupTask') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const taskId = this.getNodeParameter('taskId', i) as string;
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, `/api/tasks/groups/${groupId}/${taskId}`, {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getPersonalTask') {
				const taskId = this.getNodeParameter('taskId', i) as string;
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, `/api/tasks/me/${taskId}`, {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getGroupSubtasks') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const taskId = this.getNodeParameter('taskId', i) as string;
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, `/api/tasks/groups/${groupId}/${taskId}/subtasks`, {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getPersonalSubtasks') {
				const taskId = this.getNodeParameter('taskId', i) as string;
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, `/api/tasks/me/${taskId}/subtasks`, {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getGroupProjects') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, `/api/tasks/groups/${groupId}/projects`, {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getProjectTasks') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const projectId = this.getNodeParameter('projectId', i) as string;
				const status = this.getNodeParameter('status', i) as string;
				const qs: IDataObject = {};
				if (status) {
					qs.status = status;
				}
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, `/api/tasks/groups/${groupId}/projects/${projectId}`, {}, qs);
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getGroups') {
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, '/api/tasks/groups', {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'getGroupMembers') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const responseData = await zohoApiRequest.call(this, 'GET', baseURL, `/api/tasks/groups/${groupId}/members`, {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (
				operation === 'updateTaskTitle' ||
				operation === 'updateTaskDescription' ||
				operation === 'updateTaskPriority' ||
				operation === 'updateTaskStatus' ||
				operation === 'updateTaskProject' ||
				operation === 'updateTaskAssignee' ||
				operation === 'updateTaskDueDate' ||
				operation === 'updateTaskReminder' ||
				operation === 'updateTaskReminderBasedOnDueDate' ||
				operation === 'updateRecurringTask'
			) {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const taskId = this.getNodeParameter('taskId', i) as string;
				const jsonData = this.getNodeParameter('jsonData', i) as string;
				const body = JSON.parse(jsonData) as IDataObject;
				const responseData = await zohoApiRequest.call(this, 'PUT', baseURL, `/api/tasks/groups/${groupId}/${taskId}`, body);
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'editProject') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const projectId = this.getNodeParameter('projectId', i) as string;
				const jsonData = this.getNodeParameter('jsonData', i) as string;
				const body = JSON.parse(jsonData) as IDataObject;
				const responseData = await zohoApiRequest.call(this, 'PUT', baseURL, `/api/tasks/groups/${groupId}/projects/${projectId}`, body);
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'deleteProject') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const projectId = this.getNodeParameter('projectId', i) as string;
				const responseData = await zohoApiRequest.call(this, 'DELETE', baseURL, `/api/tasks/groups/${groupId}/projects/${projectId}`, {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'deleteGroupTask') {
				const groupId = this.getNodeParameter('groupId', i) as string;
				const taskId = this.getNodeParameter('taskId', i) as string;
				const responseData = await zohoApiRequest.call(this, 'DELETE', baseURL, `/api/tasks/groups/${groupId}/${taskId}`, {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			} else if (operation === 'deletePersonalTask') {
				const taskId = this.getNodeParameter('taskId', i) as string;
				const responseData = await zohoApiRequest.call(this, 'DELETE', baseURL, `/api/tasks/me/${taskId}`, {}, {});
				returnData.push({json: responseData as IDataObject, pairedItem: { item: i }});
			}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				throw error;
			}
		}

		return [returnData];
	}
}
