export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      _migrations: {
        Row: {
          batch: number
          duration_ms: number | null
          id: number
          name: string
          ran_at: string
        }
        Insert: {
          batch: number
          duration_ms?: number | null
          id?: number
          name: string
          ran_at?: string
        }
        Update: {
          batch?: number
          duration_ms?: number | null
          id?: number
          name?: string
          ran_at?: string
        }
        Relationships: []
      }
      admin_emails: {
        Row: {
          created_at: string
          email: string
        }
        Insert: {
          created_at?: string
          email: string
        }
        Update: {
          created_at?: string
          email?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value: Json
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: [
          {
            foreignKeyName: "app_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_events: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string | null
          created_at: string
          id: number
          ip: unknown
          metadata: Json
          subject_id: string | null
          subject_type: string | null
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_id?: string | null
          created_at?: string
          id?: number
          ip?: unknown
          metadata?: Json
          subject_id?: string | null
          subject_type?: string | null
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string | null
          created_at?: string
          id?: number
          ip?: unknown
          metadata?: Json
          subject_id?: string | null
          subject_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      file_type_icons: {
        Row: {
          created_at: string
          icon_key: string
          id: string
          label: string | null
          match_type: Database["public"]["Enums"]["icon_match_type"]
          match_value: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          icon_key: string
          id?: string
          label?: string | null
          match_type: Database["public"]["Enums"]["icon_match_type"]
          match_value: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          icon_key?: string
          id?: string
          label?: string | null
          match_type?: Database["public"]["Enums"]["icon_match_type"]
          match_value?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "file_type_icons_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      files: {
        Row: {
          checksum: string | null
          created_at: string
          deleted_at: string | null
          duration_seconds: number | null
          extension: string | null
          folder_id: string
          height: number | null
          id: string
          mime_type: string
          name: string
          owner_id: string
          preview_status: Database["public"]["Enums"]["preview_status"]
          preview_updated_at: string | null
          purge_requested_at: string | null
          share_id: string | null
          size_bytes: number
          status: Database["public"]["Enums"]["file_status"]
          taken_at: string | null
          timeline_at: string | null
          updated_at: string
          visitor_hash: string | null
          width: number | null
        }
        Insert: {
          checksum?: string | null
          created_at?: string
          deleted_at?: string | null
          duration_seconds?: number | null
          extension?: string | null
          folder_id: string
          height?: number | null
          id?: string
          mime_type: string
          name: string
          owner_id: string
          preview_status?: Database["public"]["Enums"]["preview_status"]
          preview_updated_at?: string | null
          purge_requested_at?: string | null
          share_id?: string | null
          size_bytes: number
          status?: Database["public"]["Enums"]["file_status"]
          taken_at?: string | null
          timeline_at?: string | null
          updated_at?: string
          visitor_hash?: string | null
          width?: number | null
        }
        Update: {
          checksum?: string | null
          created_at?: string
          deleted_at?: string | null
          duration_seconds?: number | null
          extension?: string | null
          folder_id?: string
          height?: number | null
          id?: string
          mime_type?: string
          name?: string
          owner_id?: string
          preview_status?: Database["public"]["Enums"]["preview_status"]
          preview_updated_at?: string | null
          purge_requested_at?: string | null
          share_id?: string | null
          size_bytes?: number
          status?: Database["public"]["Enums"]["file_status"]
          taken_at?: string | null
          timeline_at?: string | null
          updated_at?: string
          visitor_hash?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "files_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "files_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      folder_shares: {
        Row: {
          audience: Database["public"]["Enums"]["share_audience"]
          created_at: string
          created_by: string
          email: string | null
          expires_at: string | null
          file_id: string | null
          folder_id: string | null
          id: string
          last_accessed_at: string | null
          password_hash: string | null
          permission: Database["public"]["Enums"]["share_permission"]
          revoked_at: string | null
          token: string | null
        }
        Insert: {
          audience: Database["public"]["Enums"]["share_audience"]
          created_at?: string
          created_by: string
          email?: string | null
          expires_at?: string | null
          file_id?: string | null
          folder_id?: string | null
          id?: string
          last_accessed_at?: string | null
          password_hash?: string | null
          permission?: Database["public"]["Enums"]["share_permission"]
          revoked_at?: string | null
          token?: string | null
        }
        Update: {
          audience?: Database["public"]["Enums"]["share_audience"]
          created_at?: string
          created_by?: string
          email?: string | null
          expires_at?: string | null
          file_id?: string | null
          folder_id?: string | null
          id?: string
          last_accessed_at?: string | null
          password_hash?: string | null
          permission?: Database["public"]["Enums"]["share_permission"]
          revoked_at?: string | null
          token?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "folder_shares_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "folder_shares_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "folder_shares_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
        ]
      }
      folders: {
        Row: {
          ancestor_ids: string[]
          color: string | null
          created_at: string
          deleted_at: string | null
          depth: number
          id: string
          name: string
          owner_id: string
          parent_id: string | null
          purge_requested_at: string | null
          share_id: string | null
          updated_at: string
          visitor_hash: string | null
        }
        Insert: {
          ancestor_ids?: string[]
          color?: string | null
          created_at?: string
          deleted_at?: string | null
          depth?: number
          id?: string
          name: string
          owner_id: string
          parent_id?: string | null
          purge_requested_at?: string | null
          share_id?: string | null
          updated_at?: string
          visitor_hash?: string | null
        }
        Update: {
          ancestor_ids?: string[]
          color?: string | null
          created_at?: string
          deleted_at?: string | null
          depth?: number
          id?: string
          name?: string
          owner_id?: string
          parent_id?: string | null
          purge_requested_at?: string | null
          share_id?: string | null
          updated_at?: string
          visitor_hash?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "folders_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "folders_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
        ]
      }
      app_roles: {
        Row: { builtin: boolean; created_at: string; description: string; name: string }
        Insert: { builtin?: boolean; created_at?: string; description?: string; name: string }
        Update: { builtin?: boolean; created_at?: string; description?: string; name?: string }
        Relationships: []
      }
      pending_roles: {
        Row: { created_at: string; email: string; roles: string[] }
        Insert: { created_at?: string; email: string; roles?: string[] }
        Update: { created_at?: string; email?: string; roles?: string[] }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          email: string
          full_name: string | null
          id: string
          quota_bytes: number
          role: Database["public"]["Enums"]["user_role"]
          roles: string[]
          updated_at: string
          used_bytes: number
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          email: string
          full_name?: string | null
          id: string
          quota_bytes?: number
          role?: Database["public"]["Enums"]["user_role"]
          roles?: string[]
          updated_at?: string
          used_bytes?: number
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          quota_bytes?: number
          role?: Database["public"]["Enums"]["user_role"]
          roles?: string[]
          updated_at?: string
          used_bytes?: number
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      grant_role_to_email: { Args: { p_email: string; p_role: string }; Returns: string }
      has_role: { Args: { role_name: string }; Returns: boolean }
      my_roles: { Args: never; Returns: string[] }
      can_manage_share: {
        Args: { p_file_id: string; p_folder_id: string }
        Returns: boolean
      }
      can_read_folder: { Args: { p_folder_id: string }; Returns: boolean }
      can_write_folder: { Args: { p_folder_id: string }; Returns: boolean }
      folder_child_sizes: {
        Args: { p_parent_id: string }
        Returns: {
          file_count: number
          folder_id: string
          size_bytes: number
        }[]
      }
      folder_permission: { Args: { p_folder_id: string }; Returns: string }
      folder_size: {
        Args: { p_folder_id: string }
        Returns: {
          file_count: number
          size_bytes: number
        }[]
      }
      is_admin: { Args: never; Returns: boolean }
      resolve_file_icon: {
        Args: { p_ext: string; p_mime: string }
        Returns: string
      }
      share_child_sizes: {
        Args: { p_parent_id: string }
        Returns: {
          file_count: number
          folder_id: string
          size_bytes: number
        }[]
      }
    }
    Enums: {
      file_status: "pending" | "ready" | "failed"
      icon_match_type: "extension" | "mime" | "mime_prefix"
      preview_status: "none" | "pending" | "ready" | "unsupported" | "failed"
      share_audience: "public" | "email"
      share_permission: "read" | "upload"
      user_role: "user" | "admin"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      file_status: ["pending", "ready", "failed"],
      icon_match_type: ["extension", "mime", "mime_prefix"],
      preview_status: ["none", "pending", "ready", "unsupported", "failed"],
      share_audience: ["public", "email"],
      share_permission: ["read", "upload"],
      user_role: ["user", "admin"],
    },
  },
} as const

