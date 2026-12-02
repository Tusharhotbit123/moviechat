"use client";

import { useRef } from "react";
import { ChatInput } from "@/components/molecules";
import {
  AppFooter,
  AppHeader,
  MessageList,
  Welcome,
} from "@/components/organisms";
import { ChatLayout } from "@/components/templates";
import { useAutoScroll } from "@/hooks/useAutoScroll";
import { useChat } from "@/hooks/useChat";

export default function ChatPage() {
  const chat = useChat();
  const scrollRef = useRef<HTMLDivElement>(null);
  const onScroll = useAutoScroll(scrollRef, chat.messages);

  return (
    <ChatLayout
      scrollRef={scrollRef}
      onScroll={onScroll}
      header={<AppHeader />}
      footer={<AppFooter />}
      composer={
        <ChatInput
          busy={chat.busy}
          onSend={(question) => void chat.send(question)}
          onStop={chat.stop}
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
