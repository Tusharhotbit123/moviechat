"use client";

import { useRef, useState } from "react";
import { ChatInput } from "@/components/molecules";
import {
  AppHeader,
  HistoryDrawer,
  MessageList,
  Welcome,
} from "@/components/organisms";
import { ChatLayout } from "@/components/templates";
import { useAutoScroll } from "@/hooks/useAutoScroll";
import { useChat } from "@/hooks/useChat";

export default function ChatPage() {
  const chat = useChat();
  const [historyOpen, setHistoryOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const onScroll = useAutoScroll(scrollRef, chat.messages);

  const closeHistoryAnd = (action: () => void) => () => {
    action();
    setHistoryOpen(false);
  };

  return (
    <ChatLayout
      scrollRef={scrollRef}
      onScroll={onScroll}
      header={<AppHeader onOpenHistory={() => setHistoryOpen(true)} />}
      composer={
        <ChatInput
          busy={chat.busy}
          onSend={(question) => void chat.send(question)}
          onStop={chat.stop}
          onNewChat={chat.startNew}
        />
      }
      overlay={
        <HistoryDrawer
          open={historyOpen}
          conversations={chat.conversations}
          activeId={chat.conversationId}
          onClose={() => setHistoryOpen(false)}
          onNew={closeHistoryAnd(chat.startNew)}
          onOpen={(id) => closeHistoryAnd(() => chat.open(id))()}
          onDelete={chat.remove}
        />
      }
    >
      {chat.messages.length ? (
        <MessageList
          messages={chat.messages}
          busy={chat.busy}
          onRetry={chat.retry}
        />
      ) : (
        <Welcome />
      )}
    </ChatLayout>
  );
}
