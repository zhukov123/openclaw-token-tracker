const { DynamoDBClient, DeleteItemCommand } = require("@aws-sdk/client-dynamodb");

const client = new DynamoDBClient({});
const TABLE = process.env.CONNECTIONS_TABLE;

exports.handler = async (event) => {
  const connectionId = event.requestContext.connectionId;

  await client.send(new DeleteItemCommand({
    TableName: TABLE,
    Key: { connectionId: { S: connectionId } },
  }));

  return { statusCode: 200, body: "Disconnected" };
};
