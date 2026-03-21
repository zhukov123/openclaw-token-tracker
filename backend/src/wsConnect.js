const { DynamoDBClient, PutItemCommand } = require("@aws-sdk/client-dynamodb");

const client = new DynamoDBClient({});
const TABLE = process.env.CONNECTIONS_TABLE;
const API_KEY = process.env.API_KEY;

// TTL: 24 hours from now
const ttl = () => Math.floor(Date.now() / 1000) + 86400;

exports.handler = async (event) => {
  const connectionId = event.requestContext.connectionId;

  // Auth via query string: wss://...?token=<key>
  const token = event.queryStringParameters?.token;
  if (token !== API_KEY) {
    return { statusCode: 401, body: "Unauthorized" };
  }

  await client.send(new PutItemCommand({
    TableName: TABLE,
    Item: {
      connectionId: { S: connectionId },
      connectedAt:  { N: String(Date.now()) },
      ttl:          { N: String(ttl()) },
    },
  }));

  return { statusCode: 200, body: "Connected" };
};
