import { useEffect, useRef } from "react";
import { ChatComposer } from "@/components/molecules";
import { ChatHeader, MessageList, Sidebar } from "@/components/organisms";
import { ChatTemplate } from "@/components/templates";
import { useAutoScroll } from "@/hooks";
import { useUiStore } from "@/store";
import { useChat } from "./hooks";

export const ChatPage = () => {
  const chat = useChat();
  const ui = useUiStore();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scroll = useAutoScroll(scrollerRef);
  const { pinned, scrollToBottom, setHasNew } = scroll;
  useEffect(() => {
    if (pinned.current)
      scrollToBottom(
        chat.messages.some(
          (message) => message.role === "assistant" && !message.content,
        )
          ? "auto"
          : "smooth",
      );
    else if (chat.messages.length) setHasNew(true);
  }, [chat.messages, pinned, scrollToBottom, setHasNew]);
  const newChat = () => {
    chat.newChat();
    ui.closeSidebar();
  };
  const open = (id: string) => {
    void chat.openConversation(id).then(() => {
      ui.closeSidebar();
      setTimeout(() => scroll.scrollToBottom("auto"), 0);
    });
  };
  return (
    <ChatTemplate
      scrollerRef={scrollerRef}
      onScroll={scroll.onScroll}
      onMenu={ui.openSidebar}
      showNew={!scroll.atBottom && scroll.hasNew}
      onNewMessages={() => scroll.scrollToBottom()}
      sidebar={
        <Sidebar
          open={ui.sidebarOpen}
          conversations={chat.conversations}
          selectedId={chat.conversationId}
          onClose={ui.closeSidebar}
          onNew={newChat}
          onOpen={open}
          onDelete={chat.deleteConversation}
        />
      }
      header={<ChatHeader status={chat.status} busy={chat.busy} />}
      messages={
        <MessageList
          messages={chat.messages}
          busy={chat.busy}
          onPrompt={chat.setInput}
          onRegenerate={chat.regenerate}
        />
      }
      composer={
        <ChatComposer
          value={chat.input}
          busy={chat.busy}
          onChange={chat.setInput}
          onSend={() => void chat.submitPrompt(chat.input)}
          onStop={chat.stop}
        />
      }
    />
  );
};
