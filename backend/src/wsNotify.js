const { DynamoDBClient, ScanCommand, DeleteItemCommand } = require("@aws-sdk/client-dynamodb");
const { ApiGatewayManagementApiClient, PostToConnectionCommand } = require("@aws-sdk/client-apigatewaymanagementapi");

const dynamo = new DynamoDBClient({});
const CONNECTIONS_TABLE = process.env.CONNECTIONS_TABLE;
const WS_ENDPOINT = process.env.WS_ENDPOINT;

exports.handler = async (event) => {
  for (const record of event.Records) {
    // Only process INSERT and MODIFY events that have new token count data
    if (record.eventName !== "INSERT" && record.eventName !== "MODIFY") continue;

    const newImage = record.dynamodb?.NewImage;
    if (!newImage) continue;

    const payload = JSON.stringify({
      totalTokens:  Number(newImage.totalTokens?.N  || 0),
      inputTokens:  Number(newImage.inputTokens?.N  || 0),
      outputTokens: Number(newImage.outputTokens?.N || 0),
      lastUpdated:  Number(newImage.lastUpdated?.N  || 0),
      day:          String(newImage.day?.S || ""),
    });

    // Fetch all active WebSocket connections
    const { Items: connections } = await dynamo.send(new ScanCommand({
      TableName: CONNECTIONS_TABLE,
      ProjectionExpression: "connectionId",
    }));

    if (!connections || connections.length === 0) continue;

    const apiGw = new ApiGatewayManagementApiClient({ endpoint: WS_ENDPOINT });

    await Promise.all(
      connections.map(async ({ connectionId: { S: connId } }) => {
        try {
          await apiGw.send(new PostToConnectionCommand({
            ConnectionId: connId,
            Data: Buffer.from(payload),
          }));
        } catch (err) {
          // 410 Gone means the client disconnected without a clean $disconnect
          if (err.$metadata?.httpStatusCode === 410) {
            await dynamo.send(new DeleteItemCommand({
              TableName: CONNECTIONS_TABLE,
              Key: { connectionId: { S: connId } },
            }));
          }
          // Other errors: log and continue so we don't drop all other connections
          console.error(`Failed to notify connection ${connId}:`, err.message);
        }
      })
    );
  }
};
