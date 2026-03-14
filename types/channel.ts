interface NormalizedMessage {
  id: string;
  timestamp: Date;
  sender: string;
  content: string;
  channelId: string;
}

interface Channel {
  id: string;
  name: string;
  description: string;
  createdAt: Date;
  onReceive(payload: any): Promise<NormalizedMessage>;
  send(message: outGoingMessage): Promise<void>;
}
